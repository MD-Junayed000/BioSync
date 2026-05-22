/**
 * fetch with a hard timeout. Avoids hanging requests when the worker or any
 * other downstream is slow / dead.
 */
const fetchWithTimeout = async (url, options = {}, timeoutMs = 15000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

module.exports = { fetchWithTimeout };
