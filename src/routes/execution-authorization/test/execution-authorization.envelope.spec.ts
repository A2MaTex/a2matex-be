import {
  createHash,
  createCipheriv,
  createPublicKey,
  constants,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
  verify,
  generateKeyPairSync,
} from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { KeyService } from '../../../shared/services/key.service.ts';
import { ProductReleasePackageService } from '../../product-release/services/product-release-package.service.ts';
import { ExecutionAuthorizationSigner } from '../execution-authorization.signer.ts';
import {
  ExecutionLeaseClaims,
  InitialAuthorizationRequest,
  ReauthorizationRequest,
  KeyEnvelope,
  type LeaseClaims,
} from '../execution-authorization.model.ts';

vi.mock('../../../shared/config.ts', () => ({
  default: {
    API_PREFIX: 'api/v1',
    MASTER_KEY: Buffer.alloc(32, 19).toString('base64'),
  },
}));
const master = Buffer.alloc(32, 19);
const fixtureURL = new URL(
  '../../../../test/fixtures/execution-authorization/v3/',
  import.meta.url,
);
const acceptedDigest = '87141b2bd409b53da2c971c9ee9dc2e3a2e789972592e0aaa36f50d54f143e72';

function load() {
  const raw = readFileSync(new URL('protocol-vectors.json', fixtureURL));
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', fixtureURL), 'utf8'));
  expect(createHash('sha256').update(raw).digest('hex')).toBe(manifest.files[0].sha256);
  expect(manifest.files[0].sha256).toBe(acceptedDigest);
  return JSON.parse(raw.toString());
}
function wrappedKey(contentKey: Buffer, releaseId: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', master, nonce);
  cipher.setAAD(Buffer.from(`release:${releaseId}`));
  return {
    wrappedKey: Buffer.concat([cipher.update(contentKey), cipher.final(), cipher.getAuthTag()]),
    nonce,
  };
}
function open(
  encryptedKey: string,
  key: string | Buffer,
  hash = 'sha256',
  label = Buffer.alloc(0),
) {
  return privateDecrypt(
    { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: hash, oaepLabel: label },
    Buffer.from(encryptedKey, 'base64'),
  );
}

it.skipIf(!process.env.EXECUTION_AUTHORIZATION_FIXTURE_OUTPUT)(
  'explicitly generates a new public J7 fixture set without deployment configuration',
  async () => {
    const source = process.env.EXECUTION_AUTHORIZATION_FIXTURE_SOURCE;
    if (!source) throw new Error('Provide the accepted public v1 fixture source');
    const old = JSON.parse(readFileSync(source, 'utf8'));
    const kid = 'execution-envelope-fixture-v3';
    const signingDirectory = mkdtempSync(path.join(tmpdir(), 'execution-envelope-'));
    const signingFile = path.join(signingDirectory, 'private.pem');
    const signer = new ExecutionAuthorizationSigner({
      EXECUTION_AUTHORIZATION_ENABLED: true,
      EXECUTION_LEASE_SIGNING_KEY_ID: kid,
      EXECUTION_LEASE_SIGNING_KEY_FILES: JSON.stringify({ [kid]: signingFile }),
    });
    try {
      writeFileSync(signingFile, old.testKeys.backendSigningPrivateKeyPkcs8Pem, {
        flag: 'wx',
        mode: 0o600,
      });
      signer.onModuleInit();
    } finally {
      rmSync(signingDirectory, { recursive: true, force: true });
    }
    const keys = new KeyService();
    keys.onModuleInit();
    const request = InitialAuthorizationRequest.parse({
      requestId: old.ids.authorizeRequestId,
      purpose: 'START',
      executionId: old.ids.executionId,
      productId: old.ids.productId,
      releaseId: old.ids.releaseId,
      packageHash: old.package.identity.packageHash,
      runtimeSessionId: old.ids.runtimeSessionId,
      runtimePublicKey: old.testKeys.runtimePublicKey,
      runtimeKeyThumbprint: createHash('sha256')
        .update(Buffer.from(old.testKeys.runtimePublicKey, 'base64'))
        .digest('hex'),
      previousLeaseFamilyId: null,
    });
    const runtimeKey = signer.validateRuntimeKey(request);
    const fixedClock = '2026-11-27T12:00:00.000Z';
    const now = Date.parse(fixedClock) / 1000;
    const claims: LeaseClaims = {
      leaseId: old.ids.leaseId,
      leaseFamilyId: old.ids.leaseFamilyId,
      executionId: request.executionId,
      sequence: 1,
      userId: old.ids.customerId,
      entitlementId: old.ids.entitlementId,
      productId: request.productId,
      releaseId: request.releaseId,
      packageHash: request.packageHash,
      runtimeSessionId: request.runtimeSessionId,
      runtimeKeyThumbprint: request.runtimeKeyThumbprint,
      issuedAt: now,
      notBefore: now,
      refreshAfter: now + 1200,
      expiresAt: now + 1800,
    };
    const lease = signer.sign(claims, kid);
    const contentKey = Buffer.from(old.testKeys.contentKeyBase64, 'base64');
    const wrapped = wrappedKey(contentKey, request.releaseId);
    const envelope = async () =>
      keys.withKey(request.releaseId, wrapped.wrappedKey, wrapped.nonce, async (borrowed) => ({
        releaseId: request.releaseId,
        algorithm: 'RSA-OAEP-SHA256' as const,
        runtimeSessionId: request.runtimeSessionId,
        runtimeKeyThumbprint: request.runtimeKeyThumbprint,
        encryptedKey: signer.encryptContentKey(borrowed, runtimeKey),
      }));
    const first = await envelope();
    const second = await envelope();
    expect(first.encryptedKey).not.toBe(second.encryptedKey);
    const rawCiphertext = Buffer.from(first.encryptedKey, 'base64');
    rawCiphertext[0] ^= 1;
    const changed = (name: string, edits: object) => ({
      name,
      expected: 'REJECT',
      envelope: { ...first, ...edits },
    });
    const cases = [
      { name: 'valid', expected: 'OPEN', envelope: first },
      { name: 'equivalent-retry', expected: 'OPEN', envelope: second },
      changed('wrong-release', { releaseId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      changed('wrong-session', { runtimeSessionId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      changed('wrong-thumbprint', { runtimeKeyThumbprint: 'b'.repeat(64) }),
      changed('wrong-algorithm', { algorithm: 'RSA-OAEP-SHA1' }),
      changed('malformed-base64', { encryptedKey: first.encryptedKey + '!' }),
      changed('wrong-ciphertext-length', { encryptedKey: Buffer.alloc(383).toString('base64') }),
      changed('corrupted-ciphertext', { encryptedKey: rawCiphertext.toString('base64') }),
      changed('wrong-oaep-hash', {
        encryptedKey: publicEncrypt(
          { key: runtimeKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' },
          contentKey,
        ).toString('base64'),
      }),
      changed('nonempty-label', {
        encryptedKey: publicEncrypt(
          {
            key: runtimeKey,
            padding: constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256',
            oaepLabel: Buffer.from('wrong-label'),
          },
          contentKey,
        ).toString('base64'),
      }),
    ];
    for (const sample of cases.filter((c) => c.expected === 'OPEN')) {
      const decoded = open(sample.envelope.encryptedKey, old.testKeys.runtimePrivateKeyPkcs8Pem);
      expect(decoded).toEqual(contentKey);
      decoded.fill(0);
    }
    const plain = keys.decrypt(
      {
        ciphertext: Buffer.from(old.package.workflowEncBase64, 'base64'),
        nonce: Buffer.from(old.package.manifest.workflow.encryption.nonce, 'base64'),
      },
      contentKey,
    );
    expect(createHash('sha256').update(plain).digest('hex')).toBe(old.package.runtimeIrHash);
    expect(
      createHash('sha256').update(Buffer.from(old.package.zipBase64, 'base64')).digest('hex'),
    ).toBe(request.packageHash);
    const [h, p, s] = lease.split('.');
    expect(
      verify(
        null,
        Buffer.from(`${h}.${p}`),
        createPublicKey(old.testKeys.backendVerificationKeySpkiPem),
        Buffer.from(s!, 'base64url'),
      ),
    ).toBe(true);
    plain.fill(0);
    contentKey.fill(0);
    const bundle = {
      version: 3,
      testOnly: true,
      notice:
        'Intentionally public synthetic keys copied from accepted v1. Never use as deployment trust or production key material.',
      generator:
        'Backend ExecutionAuthorizationSigner and KeyService with synthetic Release key row; no database',
      fixedClock,
      verificationKeys: { [kid]: old.testKeys.backendVerificationKeySpkiPem },
      request,
      claims,
      authorization: { lease, keyEnvelope: first, serverTime: fixedClock },
      testKeys: {
        runtimePrivateKeyPkcs8Pem: old.testKeys.runtimePrivateKeyPkcs8Pem,
        runtimePublicKey: request.runtimePublicKey,
        contentKeyBase64: old.testKeys.contentKeyBase64,
      },
      package: old.package,
      cases,
    };
    // Historical v1 HTTP selections are not exported; the current location is two segments.
    bundle.package.selection = {
      packageRef: `${request.productId}/package.a2m`,
      packageHash: request.packageHash,
      launcherVersion: '0.1.0',
    };
    const bytes = Buffer.from(JSON.stringify(bundle, null, 2) + '\n');
    const manifest = {
      version: 3,
      testOnly: true,
      caseCount: cases.length,
      files: [
        { path: 'protocol-vectors.json', sha256: createHash('sha256').update(bytes).digest('hex') },
      ],
    };
    const output = process.env.EXECUTION_AUTHORIZATION_FIXTURE_OUTPUT!;
    mkdirSync(output, { recursive: false });
    writeFileSync(path.join(output, 'protocol-vectors.json'), bytes, { flag: 'wx' });
    writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {
      flag: 'wx',
    });
  },
);

describe('Published J7 envelopes from actual Backend providers', () => {
  it('pins the current claims/signature, both valid envelopes and exact unchanged package', () => {
    const f = load();
    expect(f.cases).toHaveLength(11);
    const [h, p, s] = f.authorization.lease.split('.');
    expect(ExecutionLeaseClaims.parse(JSON.parse(Buffer.from(p, 'base64url').toString()))).toEqual(
      f.claims,
    );
    expect(
      verify(
        null,
        Buffer.from(`${h}.${p}`),
        createPublicKey(Object.values(f.verificationKeys)[0] as string),
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
    expect(
      createHash('sha256').update(Buffer.from(f.package.zipBase64, 'base64')).digest('hex'),
    ).toBe(f.request.packageHash);
    const keys = new KeyService();
    keys.onModuleInit();
    for (const sample of f.cases) {
      const parsed = KeyEnvelope.safeParse(sample.envelope);
      const matches =
        parsed.success &&
        parsed.data.releaseId === f.claims.releaseId &&
        parsed.data.runtimeSessionId === f.claims.runtimeSessionId &&
        parsed.data.runtimeKeyThumbprint === f.claims.runtimeKeyThumbprint;
      const decrypt = () =>
        open(sample.envelope.encryptedKey, f.testKeys.runtimePrivateKeyPkcs8Pem);
      if (sample.expected !== 'OPEN') {
        if (matches) expect(decrypt).toThrow();
        continue;
      }
      expect(matches).toBe(true);
      const key = decrypt();
      expect(key.toString('base64')).toBe(f.testKeys.contentKeyBase64);
      const plaintext = keys.decrypt(
        {
          ciphertext: Buffer.from(f.package.workflowEncBase64, 'base64'),
          nonce: Buffer.from(f.package.manifest.workflow.encryption.nonce, 'base64'),
        },
        key,
      );
      expect(createHash('sha256').update(plaintext).digest('hex')).toBe(f.package.runtimeIrHash);
      key.fill(0);
      plaintext.fill(0);
    }
    const wrong = generateKeyPairSync('rsa', { modulusLength: 3072 });
    expect(() =>
      open(
        f.authorization.keyEnvelope.encryptedKey,
        wrong.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      ),
    ).toThrow();
  });
  it('uses actual key callbacks and clears borrowed keys after encrypt success/failure', async () => {
    const f = load();
    const keys = new KeyService();
    keys.onModuleInit();
    const key = Buffer.from(f.testKeys.contentKeyBase64, 'base64');
    const wrapped = wrappedKey(key, f.request.releaseId);
    const signer = new ExecutionAuthorizationSigner({ EXECUTION_AUTHORIZATION_ENABLED: false });
    const publicKey = signer.validateRuntimeKey(f.request);
    let borrowed: Buffer | undefined;
    const encoded = await keys.withKey(
      f.request.releaseId,
      wrapped.wrappedKey,
      wrapped.nonce,
      async (content) => {
        borrowed = content;
        return signer.encryptContentKey(content, publicKey);
      },
    );
    expect(borrowed?.every((v) => v === 0)).toBe(true);
    const decoded = open(encoded, f.testKeys.runtimePrivateKeyPkcs8Pem);
    expect(decoded).toEqual(key);
    decoded.fill(0);
    await expect(
      keys.withKey(f.request.releaseId, wrapped.wrappedKey, wrapped.nonce, async (content) => {
        borrowed = content;
        throw new Error('synthetic failure');
      }),
    ).rejects.toThrow('synthetic failure');
    expect(borrowed?.every((v) => v === 0)).toBe(true);
    expect(() => signer.encryptContentKey(Buffer.alloc(31), publicKey)).toThrow(
      'Error.ExecutionAuthorizationUnavailable',
    );
    key.fill(0);
  });
});

it('pins the Backend reauthorization handoff and verifies new-key opening, replay and supersession', () => {
  const directory = new URL(
    '../../../../test/fixtures/execution-authorization/reauthorization/',
    import.meta.url,
  );
  const bytes = readFileSync(new URL('protocol-vectors.json', directory));
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8'));
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.files[0].sha256);
  expect(manifest.files[0].sha256).toBe(
    'c1ace776e63a36fe1d2ba58bebaec47610c36a7b1ffe04976f3ef07f384c7f7e',
  );
  const fixture = JSON.parse(bytes.toString());
  const request = ReauthorizationRequest.parse(fixture.request);
  const grants = [
    fixture.initial.authorization,
    fixture.authorization,
    fixture.replayAuthorization,
    fixture.supersedingRenewal,
  ].map((authorization) => {
    const [h, p, s] = authorization.lease.split('.');
    expect(
      verify(
        null,
        Buffer.from(`${h}.${p}`),
        fixture.publicSigningKeySpkiPem,
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
    return ExecutionLeaseClaims.parse(JSON.parse(Buffer.from(p, 'base64url').toString()));
  });
  expect(grants[1]).toEqual(fixture.claims);
  expect(grants[2]).toEqual(grants[1]);
  expect(fixture.replayAuthorization.lease).toBe(fixture.authorization.lease);
  expect(grants[1]).toMatchObject({
    executionId: grants[0]!.executionId,
    leaseFamilyId: grants[0]!.leaseFamilyId,
    entitlementId: grants[0]!.entitlementId,
    packageHash: grants[0]!.packageHash,
    runtimeSessionId: request.runtimeSessionId,
    runtimeKeyThumbprint: request.runtimeKeyThumbprint,
    sequence: grants[0]!.sequence + 1,
  });
  expect(grants[1]!.runtimeSessionId).not.toBe(grants[0]!.runtimeSessionId);
  expect(grants[1]!.runtimeKeyThumbprint).not.toBe(grants[0]!.runtimeKeyThumbprint);
  expect(grants[1]!.issuedAt).toBe(grants[0]!.expiresAt);
  expect(grants[3]!.sequence).toBe(grants[1]!.sequence + 1);
  expect(grants[3]!.leaseId).not.toBe(grants[1]!.leaseId);
  const content = open(
    fixture.authorization.keyEnvelope.encryptedKey,
    fixture.testKeys.newRuntimePrivateKeyPkcs8Pem,
  );
  const initial = open(
    fixture.initial.authorization.keyEnvelope.encryptedKey,
    fixture.testKeys.oldRuntimePrivateKeyPkcs8Pem,
  );
  expect(content).toEqual(initial);
  expect(() =>
    open(
      fixture.authorization.keyEnvelope.encryptedKey,
      fixture.testKeys.oldRuntimePrivateKeyPkcs8Pem,
    ),
  ).toThrow();
  content.fill(0);
  initial.fill(0);
});

// Same in-memory ZIP reader used by the scanner tests; no filesystem extraction.
function packageEntries(bytes: Buffer): Map<string, Buffer> {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let offset = bytes.readUInt32LE(end + 16);
  const result = new Map<string, Buffer>();
  for (let i = 0; i < bytes.readUInt16LE(end + 10); i++) {
    const nameSize = bytes.readUInt16LE(offset + 28),
      extra = bytes.readUInt16LE(offset + 30),
      comment = bytes.readUInt16LE(offset + 32);
    const name = bytes.subarray(offset + 46, offset + 46 + nameSize).toString('utf8');
    const local = bytes.readUInt32LE(offset + 42);
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    const data = bytes.subarray(start, start + bytes.readUInt32LE(offset + 20));
    result.set(name, bytes.readUInt16LE(offset + 10) === 8 ? inflateRawSync(data) : data);
    offset += 46 + nameSize + extra + comment;
  }
  return result;
}

it('round-trips Set Variable config and sources through the real ZIP and enforces its version floor', async () => {
  const parity = JSON.parse(
    readFileSync(
      new URL(
        '../../workflow-validation/test/fixtures/set-variable-operations-parity.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  const keys = new KeyService();
  keys.onModuleInit();
  const service = new ProductReleasePackageService(keys);
  const input = {
    productId: '11111111-1111-4111-8111-111111111111',
    releaseId: '22222222-2222-4222-8222-222222222222',
    version: '1.0.0',
    minimumLauncherVersion: '0.1.0',
    minimumRuntimeVersion: '0.5.0',
    runtimeIr: parity.runtimeIr,
    inputSchema: parity.inputSchema,
  };
  const result = await service.buildPackage(input);
  const entries = packageEntries(result.packageBuffer);
  const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8'));
  expect(manifest.minimumRuntimeVersion).toBe('0.5.0');
  const restored = await keys.withKey(
    input.releaseId,
    result.wrappedKey,
    result.contentKeyNonce,
    async (key) =>
      JSON.parse(
        keys
          .decrypt(
            {
              ciphertext: entries.get(manifest.workflow.path)!,
              nonce: Buffer.from(manifest.workflow.encryption.nonce, 'base64'),
            },
            key,
          )
          .toString('utf8'),
      ),
  );
  expect(restored).toEqual(parity.runtimeIr);
  expect(result.packageBuffer.includes(Buffer.from('flow.set_variable'))).toBe(false);
  await expect(service.buildPackage({ ...input, minimumRuntimeVersion: '0.4.0' })).rejects.toThrow(
    'Invalid Set Variable Runtime IR metadata',
  );
  const malformed = structuredClone(parity.runtimeIr);
  malformed.nodes.find((node: { id: string }) => node.id === 'set').inputs.discount = {
    source: 'LITERAL',
    value: '5',
  };
  await expect(service.buildPackage({ ...input, runtimeIr: malformed })).rejects.toThrow(
    'Invalid Set Variable Runtime IR metadata',
  );
});

it('keeps Save Report mappings inside the encrypted workflow package', async () => {
  const parity = JSON.parse(
    readFileSync(
      new URL('../../workflow-validation/test/fixtures/save-report-parity.json', import.meta.url),
      'utf8',
    ),
  );
  const keys = new KeyService();
  keys.onModuleInit();
  const encrypt = vi.spyOn(keys, 'encrypt');
  try {
    const releaseId = '22222222-2222-4222-8222-222222222222';
    const result = await new ProductReleasePackageService(keys).buildPackage({
      productId: '11111111-1111-4111-8111-111111111111',
      releaseId,
      version: '1.0.0',
      minimumLauncherVersion: '0.1.0',
      minimumRuntimeVersion: '0.4.0',
      runtimeIr: parity.runtimeIr,
      inputSchema: parity.inputSchema,
    });
    expect(encrypt).toHaveBeenCalledOnce();
    const entries = packageEntries(result.packageBuffer);
    expect([...entries.keys()]).toEqual(['manifest.json', 'workflow.enc', 'input-schema.json']);
    const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8'));
    const workflow = entries.get(manifest.workflow.path)!;
    expect(manifest.workflow.path).toBe('workflow.enc');
    expect(createHash('sha256').update(workflow).digest('hex')).toBe(manifest.workflow.sha256);
    expect(JSON.parse(entries.get('input-schema.json')!.toString('utf8'))).toEqual(
      parity.inputSchema,
    );
    expect(Buffer.from(manifest.workflow.encryption.nonce, 'base64')).toEqual(result.contentNonce);
    expect(result.packageBuffer.includes(Buffer.from('flow.save_report'))).toBe(false);
    const restored = await keys.withKey(
      releaseId,
      result.wrappedKey,
      result.contentKeyNonce,
      async (key) =>
        JSON.parse(
          keys
            .decrypt(
              {
                ciphertext: workflow,
                nonce: Buffer.from(manifest.workflow.encryption.nonce, 'base64'),
              },
              key,
            )
            .toString('utf8'),
        ),
    );
    expect(restored).toEqual(parity.runtimeIr);
    await expect(
      new ProductReleasePackageService(keys).buildPackage({
        productId: '11111111-1111-4111-8111-111111111111',
        releaseId,
        version: '1.0.0',
        minimumLauncherVersion: '0.1.0',
        minimumRuntimeVersion: '0.3.0',
        runtimeIr: parity.runtimeIr,
        inputSchema: parity.inputSchema,
      }),
    ).rejects.toThrow('Invalid report-enabled Runtime IR metadata');
    const invalid = structuredClone(parity.runtimeIr);
    invalid.nodes.find((node: { type: string }) => node.type === 'flow.save_report').config.mode =
      'APPEND';
    await expect(
      new ProductReleasePackageService(keys).buildPackage({
        productId: '11111111-1111-4111-8111-111111111111',
        releaseId,
        version: '1.0.0',
        minimumLauncherVersion: '0.1.0',
        minimumRuntimeVersion: '0.4.0',
        runtimeIr: invalid,
        inputSchema: parity.inputSchema,
      }),
    ).rejects.toThrow('Invalid report-enabled Runtime IR metadata');
    expect(encrypt).toHaveBeenCalledOnce();
  } finally {
    encrypt.mockRestore();
  }
});
