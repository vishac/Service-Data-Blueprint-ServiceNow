/**
 * A stand-in for Microsoft Entra ID's token and key endpoints, served over HTTPS with a throwaway
 * self-signed certificate, so the production build can run the full sign-in end to end:
 * login -> (browser at Microsoft, skipped) -> callback -> token redemption -> ID token validation.
 * The server under test trusts the certificate through NODE_EXTRA_CA_CERTS.
 */
import https from 'node:https';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SignJWT, generateKeyPair, exportJWK } from 'jose';

function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
}

/**
 * Pure Node.js fallback for environments (e.g. restricted Windows sandboxes) where spawning
 * `openssl` fails: emits a self-signed X.509 v3 cert for 127.0.0.1 with SAN=IP:127.0.0.1.
 */
function generateSelfSignedLoopbackCert(keyFile: string, certFile: string): void {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

  // AlgorithmIdentifier: sha256WithRSAEncryption (1.2.840.113549.1.1.11) + NULL
  const sha256RsaAlg = derTag(0x30, Buffer.from('06092a864886f70d01010b0500', 'hex'));
  const versionV3 = derTag(0xa0, derTag(0x02, Buffer.from([0x02])));
  const serial = derTag(0x02, Buffer.from([0x01, ...crypto.randomBytes(7)]));
  // CN=127.0.0.1 (OID 2.5.4.3 = 55 04 03)
  const cnAttr = derTag(0x30, derTag(0x06, Buffer.from([0x55, 0x04, 0x03])), derTag(0x0c, Buffer.from('127.0.0.1', 'utf8')));
  const name = derTag(0x30, derTag(0x31, cnAttr));
  const now = new Date();
  const fmtUtc = (d: Date) =>
    `${String(d.getUTCFullYear()).slice(-2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}000000Z`;
  const notBefore = new Date(now.getTime() - 86_400_000);
  const notAfter = new Date(now.getTime() + 7 * 86_400_000);
  const validity = derTag(0x30, derTag(0x17, Buffer.from(fmtUtc(notBefore))), derTag(0x17, Buffer.from(fmtUtc(notAfter))));

  // Extensions: BasicConstraints CA:TRUE (2.5.29.19) + SubjectAltName IP:127.0.0.1 (2.5.29.17)
  const basicConstraints = derTag(
    0x30,
    derTag(0x06, Buffer.from([0x55, 0x1d, 0x13])),
    derTag(0x01, Buffer.from([0xff])),
    derTag(0x04, derTag(0x30, derTag(0x01, Buffer.from([0xff])))),
  );
  const san = derTag(
    0x30,
    derTag(0x06, Buffer.from([0x55, 0x1d, 0x11])),
    derTag(0x04, derTag(0x30, derTag(0x87, Buffer.from([127, 0, 0, 1])))),
  );
  const extensions = derTag(0xa3, derTag(0x30, basicConstraints, san));

  const tbs = derTag(0x30, versionV3, serial, sha256RsaAlg, name, validity, name, spkiDer, extensions);
  const sig = crypto.sign('sha256', tbs, privateKey);
  const certDer = derTag(0x30, tbs, sha256RsaAlg, derTag(0x03, Buffer.concat([Buffer.from([0x00]), sig])));
  const b64 = certDer.toString('base64').replace(/(.{64})/g, '$1\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  fs.writeFileSync(keyFile, keyPem, 'utf8');
  fs.writeFileSync(certFile, certPem, 'utf8');
}

export interface MockEntra {
  authorityHost: string;
  caFile: string;
  /** Claims for the next ID token (roles, oid, name...). nonce is taken from the authorize URL you pass to expectNonce. */
  nextClaims: Record<string, unknown>;
  expectNonce(nonce: string): void;
  tokenRequests: URLSearchParams[];
  close(): void;
}

export async function startMockEntra(tenantId: string, clientId: string): Promise<MockEntra> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-entra-'));
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  try {
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1',
      '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', keyFile, '-out', certFile,
    ], { stdio: 'ignore' });
  } catch {
    generateSelfSignedLoopbackCert(keyFile, certFile);
  }

  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'mock-kid', alg: 'RS256', use: 'sig' };
  let nonce = '';
  const state: MockEntra = {
    authorityHost: '',
    caFile: certFile,
    nextClaims: {},
    expectNonce: (n) => (nonce = n),
    tokenRequests: [],
    close: () => {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };

  const server = https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, (req, res) => {
    const url = req.url || '';
    if (req.method === 'GET' && url === `/${tenantId}/discovery/v2.0/keys`) {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (req.method === 'POST' && url === `/${tenantId}/oauth2/v2.0/token`) {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', async () => {
        state.tokenRequests.push(new URLSearchParams(body));
        const idToken = await new SignJWT({ tid: tenantId, nonce, ...state.nextClaims })
          .setProtectedHeader({ alg: 'RS256', kid: 'mock-kid' })
          .setIssuer(`${state.authorityHost}/${tenantId}/v2.0`)
          .setAudience(clientId)
          .setIssuedAt()
          .setExpirationTime('1h')
          .sign(privateKey);
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id_token: idToken, token_type: 'Bearer' }));
      });
      return;
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  state.authorityHost = `https://127.0.0.1:${(server.address() as any).port}`;
  return state;
}
