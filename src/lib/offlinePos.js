const STATE_KEY = 'brownies_pos_cached_state';
const DASH_KEY = 'brownies_pos_cached_dash';
const MOVES_KEY = 'brownies_pos_cached_moves';
const QUEUE_KEY = 'brownies_pos_offline_queue';

export function loadCachedPos() {
  try {
    return {
      state: JSON.parse(localStorage.getItem(STATE_KEY) || 'null'),
      dash: JSON.parse(localStorage.getItem(DASH_KEY) || 'null'),
      movements: JSON.parse(localStorage.getItem(MOVES_KEY) || '[]'),
    };
  } catch {
    return { state: null, dash: null, movements: [] };
  }
}

export function saveCachedPos({ state, dash, movements }) {
  if (state) localStorage.setItem(STATE_KEY, JSON.stringify(state));
  if (dash) localStorage.setItem(DASH_KEY, JSON.stringify(dash));
  if (movements) localStorage.setItem(MOVES_KEY, JSON.stringify(movements));
}

export function getOfflineQueue() {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

export function enqueueOfflineAction(action) {
  const queue = getOfflineQueue();
  queue.push({
    ...action,
    local_id: `OFF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    queued_at: new Date().toISOString(),
  });
  saveOfflineQueue(queue);
  return queue;
}

export function isNetworkError(err) {
  if (!navigator.onLine) return true;
  const msg = String(err?.message || '').toLowerCase();
  return err?.name === 'TypeError' || msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('load failed');
}
