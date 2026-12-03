// decisionEngine.js
// Simple Decision Engine – only uses rules (no AI yet)

/**
 * Makes a decision for one device based on current telemetry and policy.
 * @param {Object} telemetry - Current data about the device
 * @param {Object} policy - Rules for this device (threshold, delay, etc.)
 * @param {Object} memory - Small memory for this device (e.g. when it went low)
 * @returns {Object} decision object
 */
function makeDecision(telemetry, policy, memory = {}) {
  const now = Date.now();

  // Default result
  let action = "KEEP";
  let reason = "Normal operation";
  let source = "policy";

  // Safety: if device is marked as do-not-cut, always keep
  if (policy.doNotCut === true) {
    return {
      deviceId: telemetry.deviceId,
      action: "KEEP",
      reason: "Device is marked do-not-cut",
      confidence: 1,
      source: "safety",
      timestamp: now,
      aiRecommendationId: null
    };
  }

  // Only decide if the device is currently powered
  if (!telemetry.isPowered) {
    return {
      deviceId: telemetry.deviceId,
      action: "KEEP",
      reason: "Device is already off",
      confidence: 1,
      source: "policy",
      timestamp: now,
      aiRecommendationId: null
    };
  }

  // Check if power is below the threshold
  const isLowPower = telemetry.powerW < policy.thresholdW;

  if (isLowPower) {
    // First time we see low power → record the time
    if (!memory.lowSince) {
      memory.lowSince = now;
    }

    const lowForMs = now - memory.lowSince;
    const delayMs = (policy.delaySec || 5) * 1000;

    if (lowForMs >= delayMs) {
      action = "CUT";
      reason = `Power below ${policy.thresholdW}W for ${policy.delaySec}s`;
    } else {
      action = "WAIT";
      reason = `Power low, waiting for delay (${Math.ceil((delayMs - lowForMs)/1000)}s left)`;
    }
  } else {
    // Power is normal again → clear the low timer
    memory.lowSince = null;
    action = "KEEP";
    reason = "Power is above threshold";
  }

  return {
    deviceId: telemetry.deviceId,
    action: action,
    reason: reason,
    confidence: 1,
    source: source,
    timestamp: now,
    aiRecommendationId: null,
    // We also return the updated memory so the caller can store it
    _memory: memory
  };
}window.makeDecision = makeDecision;