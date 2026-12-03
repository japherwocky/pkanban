const API_BASE = '';

// Set once we've started redirecting an expired session, so several in-flight
// requests failing at the same time don't each kick off their own redirect.
let redirectingToLogin = false;

function handleExpiredSession() {
  if (redirectingToLogin) return;
  redirectingToLogin = true;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  if (window.location.pathname !== '/login') {
    // Mirror ProtectedRoute so the user lands back where they were after
    // logging in again.
    localStorage.setItem('redirectPath', window.location.pathname + window.location.search);
    window.location.href = '/login';
  }
}

// A create the server refused because the owner's plan has no room: a 402 with
// {"error": "plan_limit", limit, max, current, detail}. Still an Error whose
// message is the server's sentence, so a caller that just alerts e.message
// keeps working; the fields are for one that can do better.
export class PlanLimitError extends Error {
  constructor(body) {
    super(body.detail || 'Your plan has no room for that.');
    this.name = 'PlanLimitError';
    // Checked by showPlanLimit() instead of `instanceof`, which would not
    // survive two copies of this module being loaded.
    this.code = 'plan_limit';
    this.limit = body.limit;
    this.max = body.max;
    this.current = body.current;
  }
}

// The sentence to show for a failed request's JSON body. `detail` is usually a
// string, but FastAPI answers a request body that fails validation with 422 and
// `detail` as a list of {loc, msg} objects. That list went straight into
// `new Error()`, and the admin's password reset alerted "[object Object]".
export function errorMessage(body) {
  const detail = body?.detail;
  if (typeof detail === 'string' && detail) return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail
      .map((item) => {
        const msg = item?.msg || 'Invalid value';
        // loc is ['body', 'password'] and the like; 'body' says nothing useful.
        const field = Array.isArray(item?.loc)
          ? item.loc.filter((part) => part !== 'body').join('.')
          : '';
        return field ? `${field}: ${msg}` : msg;
      })
      .join('; ');
  }
  return 'Request failed';
}

export async function apiFetch(endpoint, options = {}) {
  const token = localStorage.getItem('token');
  const headers = {
    'Content-Type': 'application/json',
    ...(token && { Authorization: `Bearer ${token}` }),
    ...options.headers,
  };

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  // Sliding expiration: the server replaces a token that is nearing its expiry
  // and returns the replacement on this header, so a session in continuous use
  // never reaches the cliff. Read before the error branch -- a request can fail
  // on its own merits and still come back with a renewed token.
  const renewedToken = response.headers.get('X-Renewed-Token');
  if (renewedToken && token) {
    localStorage.setItem('token', renewedToken);
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: 'Request failed' }));
    // A 401 on a request we sent a token with means the session is no longer
    // valid (expired or revoked) -- the token passed ProtectedRoute's presence
    // check but the server rejected it. Clear it and send the user to log in,
    // instead of leaving them on a page that keeps firing doomed requests.
    // Requests made without a token (e.g. a failed login) fall through and just
    // surface their error as before.
    if (response.status === 401 && token) {
      handleExpiredSession();
    }
    if (response.status === 402 && error.error === 'plan_limit') {
      throw new PlanLimitError(error);
    }
    throw new Error(errorMessage(error));
  }

  return response.json();
}

export const api = {
  beta: {
    signup: (email) => apiFetch('/api/beta-signup', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  },
  admin: {
    status: () => apiFetch('/api/admin/status'),
    users: {
      list: () => apiFetch('/api/admin/users'),
      create: (data) => apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
      update: (userId, data) => apiFetch(`/api/admin/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
      delete: (userId) => apiFetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
      }),
      resetPassword: (userId, password) => apiFetch(`/api/admin/users/${userId}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      }),
    },
    organizations: {
      list: () => apiFetch('/api/admin/organizations'),
      create: (data) => apiFetch('/api/admin/organizations', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
      update: (orgId, data) => apiFetch(`/api/admin/organizations/${orgId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
      delete: (orgId) => apiFetch(`/api/admin/organizations/${orgId}`, {
        method: 'DELETE',
      }),
    },
    teams: {
      list: () => apiFetch('/api/admin/teams'),
      create: (data) => apiFetch('/api/admin/teams', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
      update: (teamId, data) => apiFetch(`/api/admin/teams/${teamId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
      delete: (teamId) => apiFetch(`/api/admin/teams/${teamId}`, {
        method: 'DELETE',
      }),
      members: {
        list: (teamId) => apiFetch(`/api/admin/teams/${teamId}/members`),
        available: (teamId) => apiFetch(`/api/admin/teams/${teamId}/available-members`),
        add: (teamId, username) => apiFetch(`/api/admin/teams/${teamId}/members`, {
          method: 'POST',
          body: JSON.stringify({ username }),
        }),
        remove: (teamId, userId) => apiFetch(`/api/admin/teams/${teamId}/members/${userId}`, {
          method: 'DELETE',
        }),
      },
    },
    boards: {
      list: () => apiFetch('/api/admin/boards'),
      create: (data) => apiFetch('/api/admin/boards', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
      update: (boardId, data) => apiFetch(`/api/admin/boards/${boardId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
      delete: (boardId) => apiFetch(`/api/admin/boards/${boardId}`, {
        method: 'DELETE',
      }),
    },
  },
  boards: {
    list: () => apiFetch('/api/boards'),
    // Archived cards are left out unless includeArchived is set.
    get: (id, { includeArchived = false } = {}) =>
      apiFetch(`/api/boards/${id}${includeArchived ? '?include_archived=true' : ''}`),
    create: (name) => apiFetch('/api/boards', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
    update: (id, name) => apiFetch(`/api/boards/${id}`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
    delete: (id) => apiFetch(`/api/boards/${id}`, { method: 'DELETE' }),
    // organizationId is only needed when the user belongs to more than one
    // org; the server infers it otherwise and rejects an ambiguous share
    // rather than guessing which set of people to expose the board to.
    // The org half of sharing only; teams go through boards.teams. No team_id
    // is sent, since an explicit null there means "remove every team".
    shareWithOrg: (id, isPublicToOrg, organizationId = null, orgPermission = null) => apiFetch(`/api/boards/${id}/share`, {
      method: 'POST',
      body: JSON.stringify({
        is_public_to_org: isPublicToOrg,
        organization_id: organizationId,
        ...(orgPermission ? { org_permission: orgPermission } : {}),
      }),
    }),
    teams: {
      // Adds the team, or changes its level; other teams keep theirs.
      set: (id, teamId, permission) => apiFetch(`/api/boards/${id}/teams/${teamId}`, {
        method: 'PUT',
        body: JSON.stringify({ permission }),
      }),
      remove: (id, teamId) => apiFetch(`/api/boards/${id}/teams/${teamId}`, { method: 'DELETE' }),
    },
    invites: {
      // Makes a team of you and them, shares the board with it at
      // `permission`, and mails them a link. Answers with the invite's url
      // and whether mail went out.
      create: (id, email, permission) => apiFetch(`/api/boards/${id}/invites`, {
        method: 'POST',
        body: JSON.stringify({ email, permission }),
      }),
      revoke: (id, inviteId) => apiFetch(`/api/boards/${id}/invites/${inviteId}`, { method: 'DELETE' }),
    },
  },
  columns: {
    create: (boardId, name, position) => apiFetch('/api/columns', {
      method: 'POST',
      body: JSON.stringify({ board_id: boardId, name, position }),
    }),
    update: (id, name, position) => apiFetch(`/api/columns/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name, position }),
    }),
    reorder: (columns) => apiFetch('/api/columns/reorder', {
      method: 'POST',
      body: JSON.stringify({ columns }),
    }),
    delete: (id) => apiFetch(`/api/columns/${id}`, { method: 'DELETE' }),
  },
  cards: {
    create: (columnId, title, position, description = null) => apiFetch('/api/cards', {
      method: 'POST',
      body: JSON.stringify({ column_id: columnId, title, position, description }),
    }),
    update: (id, title, description, position, column) => apiFetch(`/api/cards/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ title, description, position, column_id: column }),
    }),
    reorder: (cards) => apiFetch('/api/cards/reorder', {
      method: 'POST',
      body: JSON.stringify({ cards }),
    }),
    delete: (id) => apiFetch(`/api/cards/${id}`, { method: 'DELETE' }),
    archive: (id) => apiFetch(`/api/cards/${id}/archive`, { method: 'POST' }),
    unarchive: (id) => apiFetch(`/api/cards/${id}/unarchive`, { method: 'POST' }),
    // Cards matching `q` on every board the user can open, best first.
    search: (q, { boardId = null, limit = null, signal } = {}) => {
      const params = new URLSearchParams({ q });
      if (boardId != null) params.set('board_id', boardId);
      if (limit != null) params.set('limit', limit);
      return apiFetch(`/api/search?${params}`, { signal });
    },
  },
  comments: {
    create: (cardId, content) => apiFetch('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ card_id: cardId, content }),
    }),
    list: (cardId) => apiFetch(`/api/cards/${cardId}/comments`),
    update: (commentId, content) => apiFetch(`/api/comments/${commentId}`, {
      method: 'PUT',
      body: JSON.stringify({ content }),
    }),
    delete: (commentId) => apiFetch(`/api/comments/${commentId}`, { method: 'DELETE' }),
  },
  organizations: {
    list: () => apiFetch('/api/organizations'),
    get: (id) => apiFetch(`/api/organizations/${id}`),
    create: (name) => apiFetch('/api/organizations', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
    update: (id, name) => apiFetch(`/api/organizations/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    }),
    members: {
      list: (orgId) => apiFetch(`/api/organizations/${orgId}/members`),
      add: (orgId, username) => apiFetch(`/api/organizations/${orgId}/members`, {
        method: 'POST',
        body: JSON.stringify({ username }),
      }),
      remove: (orgId, userId) => apiFetch(`/api/organizations/${orgId}/members/${userId}`, {
        method: 'DELETE',
      }),
    },
    teams: {
      list: (orgId) => apiFetch(`/api/organizations/${orgId}/teams`),
      create: (orgId, name) => apiFetch(`/api/organizations/${orgId}/teams`, {
        method: 'POST',
        body: JSON.stringify({ name }),
      }),
    },
    invites: {
      list: (orgId) => apiFetch(`/api/organizations/${orgId}/invites`),
      create: (orgId, email) => apiFetch(`/api/organizations/${orgId}/invites`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
      revoke: (orgId, inviteId) => apiFetch(`/api/organizations/${orgId}/invites/${inviteId}`, {
        method: 'DELETE',
      }),
    },
  },
  teams: {
    update: (id, name) => apiFetch(`/api/teams/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name }),
    }),
    delete: (id) => apiFetch(`/api/teams/${id}`, { method: 'DELETE' }),
    members: {
      list: (teamId) => apiFetch(`/api/teams/${teamId}/members`),
      add: (teamId, username) => apiFetch(`/api/teams/${teamId}/members`, {
        method: 'POST',
        body: JSON.stringify({ username }),
      }),
      remove: (teamId, userId) => apiFetch(`/api/teams/${teamId}/members/${userId}`, {
        method: 'DELETE',
      }),
    },
    invites: {
      list: (teamId) => apiFetch(`/api/teams/${teamId}/invites`),
      create: (teamId, email) => apiFetch(`/api/teams/${teamId}/invites`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
      revoke: (teamId, inviteId) => apiFetch(`/api/teams/${teamId}/invites/${inviteId}`, {
        method: 'DELETE',
      }),
    },
  },
  me: {
    usage: () => apiFetch('/api/me/usage'),
    // Teams the caller can share a board with: their own, and their orgs'.
    teams: () => apiFetch('/api/me/teams'),
    changePassword: (current_password, new_password) =>
      apiFetch('/api/me/password', {
        method: 'POST',
        body: JSON.stringify({ current_password, new_password }),
      }),
  },
  billing: {
    // Each resolves to {url}: Stripe's hosted page, which the caller sends the
    // browser to. Nothing here changes the plan -- only Stripe's webhook does.
    checkout: () => apiFetch('/api/billing/checkout', { method: 'POST' }),
    portal: () => apiFetch('/api/billing/portal', { method: 'POST' }),
  },
  apiKeys: {
    list: () => apiFetch('/api/api-keys'),
    create: (name, expiresAt) => apiFetch('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, expires_at: expiresAt }),
    }),
    revoke: (id) => apiFetch(`/api/api-keys/${id}`, { method: 'DELETE' }),
    activate: (id) => apiFetch(`/api/api-keys/${id}/activate`, { method: 'POST' }),
  },
  deviceLogin: {
    get: (code) => apiFetch(`/api/auth/device/${encodeURIComponent(code)}`),
    approve: (code) => apiFetch(`/api/auth/device/${encodeURIComponent(code)}/approve`, { method: 'POST' }),
    deny: (code) => apiFetch(`/api/auth/device/${encodeURIComponent(code)}/deny`, { method: 'POST' }),
  },
  // An app's OAuth sign-in, approved on /oauth/consent.
  oauthRequest: {
    get: (id) => apiFetch(`/api/oauth/requests/${encodeURIComponent(id)}`),
    approve: (id) => apiFetch(`/api/oauth/requests/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
    deny: (id) => apiFetch(`/api/oauth/requests/${encodeURIComponent(id)}/deny`, { method: 'POST' }),
  },
  invites: {
    get: (token) => apiFetch(`/api/invites/${token}`),
    accept: (token) => apiFetch(`/api/invites/${token}/accept`, { method: 'POST' }),
  },
  auth: {
    // All unauthenticated. apiFetch only force-logs-out on a 401 when a token
    // was actually sent, so these surface their errors normally.
    signup: (username, email, password) => apiFetch('/api/signup', {
      method: 'POST',
      body: JSON.stringify({ username, email, password }),
    }),
    verifyEmail: (token) => apiFetch('/api/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
    resendVerification: (email) => apiFetch('/api/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  },
};
