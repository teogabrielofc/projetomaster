type HeaderValue = string | string[] | undefined;
type ParamValue = any;

interface RequestLike {
  headers: Record<string, HeaderValue>;
  body?: Record<string, ParamValue>;
  query?: Record<string, ParamValue>;
}

const firstHeader = (value: HeaderValue): string | undefined => {
  if (Array.isArray(value)) return value[0];
  return value;
};

const parseCookieHeader = (cookieHeader?: string): Record<string, string> => {
  const cookies: Record<string, string> = {};

  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rawValue] = part.trim().split('=');
    if (!rawName || rawValue.length === 0) continue;

    cookies[rawName] = decodeURIComponent(rawValue.join('='));
  }

  return cookies;
};

const firstParam = (value: ParamValue): string | undefined => {
  if (Array.isArray(value)) return value[0];
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'object') return undefined;
  return String(value);
};

export const extractSessionCredentials = (req: RequestLike) => {
  const explicitMcboxKey =
    firstHeader(req.headers.mcboxkey) ||
    firstHeader(req.headers.mcbox_key);
  const cookies = parseCookieHeader(firstHeader(req.headers.cookie));
  const authorization = firstHeader(req.headers.authorization);
  const token = authorization?.replace(/^Bearer\s+/i, '');
  const bodyMcboxKey =
    firstParam(req.body?.mcboxkey) ||
    firstParam(req.body?.mcbox_key);
  const queryMcboxKey =
    firstParam(req.query?.mcboxkey) ||
    firstParam(req.query?.mcbox_key);
  const bodyToken =
    firstParam(req.body?.token) ||
    firstParam(req.body?.access_token);
  const queryToken =
    firstParam(req.query?.token) ||
    firstParam(req.query?.access_token);

  return {
    mcboxKey: explicitMcboxKey || cookies.mcboxkey || bodyMcboxKey || queryMcboxKey,
    token: token || bodyToken || queryToken || undefined
  };
};
