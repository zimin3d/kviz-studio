export function getHostPin() {
  return localStorage.getItem('kviz_host_pin') || '';
}

export function setHostPin(pin) {
  localStorage.setItem('kviz_host_pin', pin);
}

export function clearHostPin() {
  localStorage.removeItem('kviz_host_pin');
}

async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.hostAuth) {
    headers['x-host-pin'] = getHostPin();
  }
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    ...options,
    headers,
    body:
      options.body && !(options.body instanceof FormData)
        ? JSON.stringify(options.body)
        : options.body
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Ошибка запроса (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  getNetworkInfo: () => request('/api/network-info'),
  getRoomInfo: (code) => request(`/api/rooms/${encodeURIComponent(code)}`),
  getRoomQr: (code, origin) =>
    request(
      `/api/rooms/${encodeURIComponent(code)}/qr?origin=${encodeURIComponent(origin || window.location.origin)}`
    ),
  verifyPin: (pin) => request('/api/host/verify', { method: 'POST', body: { pin } }),
  getServerInfo: () => request('/api/host/server-info', { hostAuth: true }),
  getQrCode: (url) => request(`/api/host/qr?url=${encodeURIComponent(url)}`, { hostAuth: true }),
  listQuizzes: () => request('/api/host/quizzes', { hostAuth: true }),
  getQuiz: (id) => request(`/api/host/quizzes/${encodeURIComponent(id)}`, { hostAuth: true }),
  createQuiz: (quiz) => request('/api/host/quizzes', { method: 'POST', body: quiz, hostAuth: true }),
  updateQuiz: (id, quiz) =>
    request(`/api/host/quizzes/${encodeURIComponent(id)}`, { method: 'PUT', body: quiz, hostAuth: true }),
  duplicateQuiz: (id) =>
    request(`/api/host/quizzes/${encodeURIComponent(id)}/duplicate`, { method: 'POST', hostAuth: true }),
  deleteQuiz: (id) =>
    request(`/api/host/quizzes/${encodeURIComponent(id)}`, { method: 'DELETE', hostAuth: true }),
  uploadImage: (file) => {
    const form = new FormData();
    form.append('image', file);
    return request('/api/host/upload', { method: 'POST', body: form, hostAuth: true });
  },
  uploadMedia: (file) => {
    const form = new FormData();
    form.append('media', file);
    return request('/api/host/upload-media', { method: 'POST', body: form, hostAuth: true });
  },
  exportQuiz: (id) =>
    request(`/api/host/quizzes/${encodeURIComponent(id)}/export`, { hostAuth: true }),
  importQuiz: (payload) =>
    request('/api/host/quizzes/import', { method: 'POST', body: payload, hostAuth: true }),
  listRooms: () => request('/api/host/rooms', { hostAuth: true }),
  createRoom: (payload) => request('/api/host/rooms', { method: 'POST', body: payload, hostAuth: true }),
  deleteRoom: (code) =>
    request(`/api/host/rooms/${encodeURIComponent(code)}`, { method: 'DELETE', hostAuth: true }),
  listHistory: () => request('/api/host/history', { hostAuth: true })
};
