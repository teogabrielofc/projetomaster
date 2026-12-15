import axios from 'axios';

interface GoogleTokenInfo {
  iss: string;
  azp: string;
  aud: string;
  sub: string;
  at_hash: string;
  name: string;
  picture: string;
  given_name: string;
  family_name: string;
  locale: string;
  iat: number;
  exp: number;
  email: string;
  email_verified: boolean;
}

export class GoogleAuthService {
  private allowedClientIds: string[];
  
  constructor() {
    const raw = (process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_CLIENT_ID || '').trim();
    this.allowedClientIds = raw
      ? raw.split(',').map(s => s.trim()).filter(Boolean)
      : [];
  }

  /**
   * Validar token do Google ID
   * @param idToken - Token recebido do Google Sign-In
   * @returns Informações do usuário se o token for válido
   */
  async verifyToken(idToken: string): Promise<GoogleTokenInfo | null> {
    try {
      if (!idToken || this.allowedClientIds.length === 0) return null;

      // Strict mode: valida o token real
      const response = await axios.get<GoogleTokenInfo>(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
        { timeout: 10000 }
      );

      const tokenInfo = response.data;

      const issuerOk = tokenInfo.iss === 'accounts.google.com' || tokenInfo.iss === 'https://accounts.google.com';
      if (!issuerOk) {
        console.error('Invalid token issuer:', tokenInfo.iss);
        return null;
      }

      const audOk = this.allowedClientIds.includes(tokenInfo.aud);
      if (!audOk) {
        console.error('Client ID does not match. aud:', tokenInfo.aud, 'azp:', tokenInfo.azp, 'allowed:', this.allowedClientIds);
        return null;
      }

      const now = Date.now() / 1000;
      if (!Number.isFinite(Number(tokenInfo.exp)) || Number(tokenInfo.exp) <= now ||
          typeof tokenInfo.sub !== 'string' || !tokenInfo.sub.trim()) {
        console.error('Token expired');
        return null;
      }

      return tokenInfo;
    } catch {
      // Axios errors may contain the credential in the request URL.
      console.error('Google token validation failed');
      return null;
    }
  }

}

export default new GoogleAuthService();
