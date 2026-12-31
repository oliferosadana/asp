export function getToken() {
  return localStorage.getItem('brownies_pos_token');
}

export function setToken(token) {
  if (token) {
    localStorage.setItem('brownies_pos_token', token);
  } else {
    localStorage.removeItem('brownies_pos_token');
  }
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (res.status === 204) return null;

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/csv') || contentType.includes('spreadsheetml') || contentType.includes('octet-stream')) {
    if (!res.ok) throw new Error('Gagal mengunduh file');
    const disp = res.headers.get('content-disposition') || '';
    const match = disp.match(/filename="([^"]+)"/);
    const blob = await res.blob();
    blob._filename = match ? match[1] : null;
    return blob;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request gagal (${res.status})`);
  }
  return data;
}

export function formatRp(value) {
  const num = Number(value) || 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(num);
}

export function formatDateTime(dt) {
  if (!dt) return '-';
  return dt.replace('T', ' ').slice(0, 16);
}
