import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { UpstreamProtocol } from '../packages/contracts/src/index.ts';

/**
 * Optional Ed25519 signing for author-side packaging.
 *
 * The private key stays on the author's machine (a PEM file referenced by the environment
 * variable or a CLI option); only the public key and signature enter the package. A
 * signature is computed after all deployment substitutions so it covers the final
 * manifest (origin, path templates, capabilities) and the exact source.
 */
export const SIGNING_KEY_ENV = 'AGENT_TABSET_SIGNING_KEY';
const MAX_SIGNING_KEY_BYTES = 16 * 1024;

export function resolveSigningKeyPath(explicit?: string): string | undefined {
  const value = explicit ?? process.env[SIGNING_KEY_ENV];
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

export async function signAdapterPackage(
  pack: unknown,
  protocol: UpstreamProtocol,
  signingKeyPath: string | undefined,
): Promise<unknown> {
  if (signingKeyPath === undefined || signingKeyPath === '') return pack;
  const signPayload = protocol.adapterSigningPayload;
  if (signPayload === undefined) {
    throw new Error(
      'The pinned AgentTabset contract does not export adapterSigningPayload; cannot sign.',
    );
  }
  if (typeof pack !== 'object' || pack === null) {
    throw new Error('Cannot sign a non-object adapter package.');
  }
  const record = pack as { manifest: Record<string, unknown>; source: string };
  if (record.manifest['schemaVersion'] !== 3) {
    throw new Error('Signing requires a schemaVersion 3 package.');
  }
  if (record.manifest['publisher'] !== undefined) {
    throw new Error('Expected an unsigned V3 package before signing.');
  }

  let bytes: Buffer;
  try {
    bytes = await readFile(signingKeyPath);
  } catch (error) {
    throw new Error(
      `Could not read signing key: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (bytes.byteLength > MAX_SIGNING_KEY_BYTES) {
    throw new Error(`Signing key is larger than ${MAX_SIGNING_KEY_BYTES} bytes.`);
  }
  const key = createPrivateKey(bytes);
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error('Signing key must be an Ed25519 private key.');
  }
  const publicKey = createPublicKey(key)
    .export({ type: 'spki', format: 'der' })
    .subarray(-32)
    .toString('hex');
  const signature = sign(null, Buffer.from(signPayload(pack)), key).toString('hex');
  const signed = {
    manifest: { ...record.manifest, publisher: { publicKey, signature } },
    source: record.source,
  };
  return protocol.parseAdapterBundle(JSON.stringify(signed));
}
