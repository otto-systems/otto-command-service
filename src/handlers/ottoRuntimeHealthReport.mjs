/**
 * Otto Runtime Health Report Handler
 * Generates comprehensive health snapshots of the Otto runtime
 * 
 * Part of Sprint O1 Observability Foundation
 * Integrates with failure analysis engine and logging framework
 */

export async function handleOttoRuntimeHealthReport(input, context) {
  const { logger, failureAnalyzer, startupTracer, commandTracer, routeValidator } = context;
  
  try {
    const healthReport = generateHealthReport(context);
    
    return {
      success: true,
      status: computeOverallStatus(healthReport),
      report: healthReport,
      timestamp: new Date().toISOString(),
      recommendations: generateRecommendations(healthReport)
    };
  } catch (error) {
    logger?.error('health-report-generation-failed', error);
    
    return {
      success: false,
      error: error.message,
      status: 'CRITICAL',
      timestamp: new Date().toISOString()
    };
  }
}

function generateHealthReport(context) {
  const report = {
    summary: {
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: process.env.NODE_ENV || 'unknown'
    },
    startup: evaluateStartupHealth(context),
    components: evaluateComponentHealth(context),
    resources: evaluateResourceHealth(),
    registrations: evaluateRegistrations(context),
    failures: gatherRecentFailures(context)
  };
  
  return report;
}

function evaluateStartupHealth(context) {
  const { startupTracer } = context;
  
  if (!startupTracer) {
    return {
      status: 'UNKNOWN',
      phases: [],
      message: 'No startup trace available'
    };
  }
  
  const trace = startupTracer.getTrace?.();
  if (!trace) {
    return {
      status: 'UNKNOWN',
      phases: [],
      message: 'Startup tracing not initialized'
    };
  }
  
  const failedPhases = trace.phases?.filter(p => p.status === 'failed') || [];
  const allPhasesComplete = trace.phases?.every(p => p.status !== 'pending') || false;
  
  return {
    status: failedPhases.length > 0 ? 'FAILED' : allPhasesComplete ? 'HEALTHY' : 'DEGRADED',
    startupId: trace.startupId,
    totalDuration: trace.endTime - trace.startTime,
    phases: trace.phases || [],
    failedPhases: failedPhases,
    message: failedPhases.length > 0 
      ? `Startup failed during: ${failedPhases.map(p => p.name).join(', ')}`
      : 'Startup completed successfully'
  };
}

function evaluateComponentHealth(context) {
  const { routeValidator } = context;
  
  const components = {
    kernel: { status: 'HEALTHY', checks: [] },
    command_service: { status: 'HEALTHY', checks: [] },
    routes: { status: 'HEALTHY', checks: [] },
    navigation: { status: 'HEALTHY', checks: [] }
  };
  
  // Validate routes if available
  if (routeValidator) {
    try {
      const validationResult = routeValidator.validate?.();
      if (validationResult?.issues?.length > 0) {
        components.routes.status = 'DEGRADED';
        components.routes.checks = validationResult.issues;
      }
    } catch (e) {
      components.routes.status = 'UNKNOWN';
      components.routes.error = e.message;
    }
  }
  
  return components;
}

function evaluateResourceHealth() {
  const resources = {
    memory: {
      status: 'HEALTHY',
      usage: process.memoryUsage()
    },
    cpu: {
      status: 'HEALTHY',
      usage: process.cpuUsage()
    },
    disk: {
      status: 'UNKNOWN',
      message: 'Disk monitoring requires filesystem access'
    }
  };
  
  // Check memory usage
  const heapUsedPercent = resources.memory.usage.heapUsed / resources.memory.usage.heapTotal;
  if (heapUsedPercent > 0.9) {
    resources.memory.status = 'CRITICAL';
    resources.memory.message = `Heap memory at ${(heapUsedPercent * 100).toFixed(1)}%`;
  } else if (heapUsedPercent > 0.75) {
    resources.memory.status = 'DEGRADED';
    resources.memory.message = `Heap memory at ${(heapUsedPercent * 100).toFixed(1)}%`;
  }
  
  return resources;
}

function evaluateRegistrations(context) {
  const { routeValidator } = context;
  
  const registrations = {
    routes: 0,
    panels: 0,
    navigation: 0,
    features: 0,
    missing: []
  };
  
  if (routeValidator) {
    try {
      // Count registered items
      const validation = routeValidator.validate?.();
      registrations.routes = validation?.routes?.length || 0;
      registrations.panels = validation?.panels?.length || 0;
      
      // Identify missing registrations
      validation?.issues?.forEach(issue => {
        if (issue.severity === 'CRITICAL' && issue.type === 'missing') {
          registrations.missing.push({
            type: issue.type,
            name: issue.name,
            reason: issue.message
          });
        }
      });
    } catch (e) {
      registrations.error = e.message;
    }
  }
  
  return registrations;
}

function gatherRecentFailures(context) {
  const { failureAnalyzer } = context;
  
  const failures = {
    recent: [],
    patterns: [],
    mostCommon: null
  };
  
  if (failureAnalyzer) {
    try {
      // Get recent failures from analyzer
      const recentFailures = failureAnalyzer.getRecentFailures?.() || [];
      failures.recent = recentFailures.slice(0, 10).map(f => ({
        id: f.id,
        classification: f.classification,
        severity: f.severity,
        timestamp: f.timestamp,
        message: f.message
      }));
      
      // Identify patterns
      const classifications = new Map();
      recentFailures.forEach(f => {
        const count = classifications.get(f.classification) || 0;
        classifications.set(f.classification, count + 1);
      });
      
      failures.patterns = Array.from(classifications.entries())
        .map(([classification, count]) => ({ classification, count }))
        .sort((a, b) => b.count - a.count);
      
      failures.mostCommon = failures.patterns[0]?.classification || null;
    } catch (e) {
      failures.error = e.message;
    }
  }
  
  return failures;
}

function computeOverallStatus(report) {
  const statuses = [
    report.startup?.status,
    report.components?.kernel?.status,
    report.components?.command_service?.status,
    report.components?.routes?.status,
    report.resources?.memory?.status,
    report.resources?.cpu?.status
  ].filter(s => s);
  
  if (statuses.includes('CRITICAL') || statuses.includes('FAILED')) {
    return 'CRITICAL';
  }
  if (statuses.includes('DEGRADED')) {
    return 'DEGRADED';
  }
  if (statuses.every(s => s === 'HEALTHY')) {
    return 'HEALTHY';
  }
  
  return 'UNKNOWN';
}

function generateRecommendations(report) {
  const recommendations = [];
  
  // Startup recommendations
  if (report.startup?.status === 'FAILED') {
    recommendations.push({
      severity: 'CRITICAL',
      category: 'startup',
      issue: `Startup failed during: ${report.startup.failedPhases?.map(p => p.name).join(', ')}`,
      steps: [
        'Review startup trace for detailed phase failure information',
        'Check kernel initialization order',
        'Verify all dependencies are available',
        'Enable startup tracing for more details'
      ]
    });
  }
  
  // Memory recommendations
  if (report.resources?.memory?.status === 'CRITICAL') {
    recommendations.push({
      severity: 'CRITICAL',
      category: 'resources',
      issue: 'Heap memory critically high',
      steps: [
        'Investigate memory leaks',
        'Enable heap snapshots for analysis',
        'Consider increasing heap size',
        'Profile running commands for memory usage'
      ]
    });
  } else if (report.resources?.memory?.status === 'DEGRADED') {
    recommendations.push({
      severity: 'WARN',
      category: 'resources',
      issue: 'Heap memory running high',
      steps: [
        'Monitor memory trend over time',
        'Profile long-running commands',
        'Consider cleanup strategies',
        'Enable detailed memory logging'
      ]
    });
  }
  
  // Registration recommendations
  if (report.registrations?.missing?.length > 0) {
    recommendations.push({
      severity: 'WARN',
      category: 'registrations',
      issue: `Missing registrations: ${report.registrations.missing.map(m => m.name).join(', ')}`,
      steps: [
        'Verify all components are loaded',
        'Check component initialization order',
        'Review module dependencies',
        'Enable module load tracing'
      ]
    });
  }
  
  // Failure pattern recommendations
  if (report.failures?.mostCommon) {
    recommendations.push({
      severity: 'INFO',
      category: 'failures',
      issue: `Most common failure type: ${report.failures.mostCommon}`,
      steps: [
        'Review failure analysis for root causes',
        'Check for recent code changes',
        'Enable detailed logging for this component',
        'Create targeted test cases'
      ]
    });
  }
  
  return recommendations;
}

export default handleOttoRuntimeHealthReport;
