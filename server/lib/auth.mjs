// OAuth 2.1 resource-server side for a self-hosted HTTP deployment. The server never issues tokens; it verifies bearer
// JWTs from an authorization server (for example Amazon Cognito, see docs/self-hosting.md) and tells clients where to get one
// (RFC 9728 protected-resource metadata), which is how claude.ai and Claude Desktop discover the sign-in.
//
//   AUTH_ISSUER    https://cognito-idp.<region>.amazonaws.com/<pool id>   (unset = no authentication, local use)
//   AUTH_AUDIENCE  the app client id; access tokens must carry it as aud or client_id
//   AUTH_JWKS_URL  defaults to <issuer>/.well-known/jwks.json
//   AUTH_SERVERS   comma-separated authorization server URLs to advertise (defaults to the issuer)
import { createRemoteJWKSet, jwtVerify } from 'jose';

export function authConfig(env = process.env) {
  const issuer = env.AUTH_ISSUER?.trim();
  if (!issuer) return null;
  const base = issuer.replace(/\/$/, '');
  return {
    issuer,
    audience: env.AUTH_AUDIENCE?.trim() || null,
    jwksUrl: env.AUTH_JWKS_URL?.trim() || `${base}/.well-known/jwks.json`,
    authServers: (env.AUTH_SERVERS || issuer).split(',').map((s) => s.trim()).filter(Boolean),
  };
}

/** The public origin of this deployment, from the request (App Runner and Caddy forward the original host). */
export function publicOrigin(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').toString().split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  return `${proto}://${host}`;
}

export function protectedResourceMetadata(cfg, origin) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: cfg.authServers,
    bearer_methods_supported: ['header'],
    scopes_supported: ['openid', 'email', 'profile'],
    resource_name: 'stemleaf',
  };
}

/** Express middleware: verifies the bearer token, sets req.auth (the SDK passes it to tool handlers as authInfo). */
export function authMiddleware(cfg) {
  const jwks = createRemoteJWKSet(new URL(cfg.jwksUrl));
  return async function requireBearer(req, res, next) {
    const challenge = (reason) => {
      const meta = `${publicOrigin(req)}/.well-known/oauth-protected-resource`;
      res.set('WWW-Authenticate', `Bearer realm="stemleaf", resource_metadata="${meta}"${reason ? `, error="invalid_token", error_description="${reason}"` : ''}`);
      res.status(401).json({ error: 'unauthorized', resource_metadata: meta });
    };
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m) return challenge();
    try {
      const { payload } = await jwtVerify(m[1], jwks, { issuer: cfg.issuer });
      if (cfg.audience) {
        const aud = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
        if (!aud.includes(cfg.audience) && payload.client_id !== cfg.audience) return challenge('audience mismatch');
      }
      if (payload.token_use && payload.token_use !== 'access') return challenge('not an access token');
      req.auth = {
        token: m[1],
        clientId: String(payload.client_id ?? payload.azp ?? 'unknown'),
        scopes: String(payload.scope ?? '').split(' ').filter(Boolean),
        expiresAt: payload.exp,
        extra: { sub: String(payload.sub), username: payload.username ?? payload['cognito:username'] ?? payload.email ?? null },
      };
      next();
    } catch (e) {
      challenge(e?.code === 'ERR_JWT_EXPIRED' ? 'token expired' : 'invalid token');
    }
  };
}

/** Owner key for dataset scoping: the token subject when authenticated, else one shared local owner. */
export function ownerOf(extra) {
  return extra?.authInfo?.extra?.sub ? `user:${extra.authInfo.extra.sub}` : 'local';
}
