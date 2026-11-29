# Backend execution authorization signing setup

Backend uses an Ed25519 private PEM to sign execution permission. Runtime uses
its matching public PEM to verify permission. The private key and exported public key live in this repository's
`configs/keys` directory and are excluded from Git. Backend keys are also excluded
from Docker build context and images.

This signing pair is separate from Runtime's session RSA pair. Runtime generates
and keeps that RSA private key itself; Backend uses the session RSA public key
to encrypt the Release content key for that Runtime session.

## 1. Generate keys once for a new environment

For an existing deployment, reuse its existing signing identity. Do not overwrite
its PEM files or replace key material under the same key ID.

From the Backend checkout, run this Node.js 22 command. It refuses to overwrite
existing files and prints paths only. Both outputs stay in this repository. Change `staging-lease` for another environment.

```bash
node --input-type=module - configs/keys/staging-lease.private.pem configs/keys/staging-lease.public.pem <<'NODE'
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const [privateFile, publicFile] = process.argv.slice(2).map(path => resolve(path));
if (!privateFile || !publicFile || existsSync(privateFile) || existsSync(publicFile)) {
  throw new Error('Choose two new key file paths; existing keys must be reused');
}
for (const path of [privateFile, publicFile]) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
}
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
writeFileSync(privateFile, privateKey.export({ format: 'pem', type: 'pkcs8' }), { flag: 'wx', mode: 0o600 });
writeFileSync(publicFile, publicKey.export({ format: 'pem', type: 'spki' }), { flag: 'wx', mode: 0o600 });
console.log('Backend private PEM:', privateFile);
console.log('Public PEM to distribute:', publicFile);
NODE
```

The key ID is an operator-chosen label, not a value downloaded from a service.
Only distribute the public PEM to Runtime installations.

## 2. Configure Backend

Add or replace these settings in local `a2matex-be/.env`:

```dotenv
EXECUTION_AUTHORIZATION_ENABLED=true
EXECUTION_LEASE_SIGNING_KEY_ID=staging-lease
EXECUTION_LEASE_SIGNING_KEY_FILES='{"staging-lease":"configs/keys/staging-lease.private.pem"}'
EXECUTION_LEASE_DURATION_SECONDS=1800
EXECUTION_LEASE_RENEWAL_LEAD_SECONDS=600
```

`EXECUTION_LEASE_SIGNING_KEY_FILES` is a JSON map of exact key ID to private PEM
file path. Relative paths resolve from Backend's working directory, normally the
project root. Absolute paths are accepted. Files are loaded once at startup.
Remove the obsolete `EXECUTION_LEASE_SIGNING_KEYS` inline-PEM env setting.
Programmatic fixture signers can still supply inline keys; application env uses files.
When using a secret manager to set process env directly, omit the outer `.env`
single quotes and provide the JSON object text as the value.

| Setting                                | Rule                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `EXECUTION_AUTHORIZATION_ENABLED`      | Default `false`; enabled startup requires valid signing configuration.                                                        |
| `EXECUTION_LEASE_SIGNING_KEY_ID`       | Active ID, 1–64 ASCII letters/digits/dot/underscore/hyphen; must exist in the file map.                                       |
| `EXECUTION_LEASE_SIGNING_KEY_FILES`    | JSON map of IDs to readable Ed25519 PKCS8 private PEM files. Keep previous signing keys while retained grants require replay. |
| `EXECUTION_LEASE_DURATION_SECONDS`     | Default `1800`; range `2`–`604800`.                                                                                           |
| `EXECUTION_LEASE_RENEWAL_LEAD_SECONDS` | Default `600`; positive and shorter than the lifetime.                                                                        |

Missing files, invalid JSON/duplicate IDs, wrong key types and a missing active
ID fail enabled startup with a safe error. Key contents are not logged. Restart
local API with `npm run start:dev` after changing settings or files.

## 3. Export and distribute public trust

Give Runtime's deployment owner the exact active key ID and the matching exported
PUBLIC KEY PEM. The receiving installation chooses its own public-key location
and configuration; this guide does not assume another repository is checked out.
Do not send the private PEM. Public trust must be installed before Backend begins
issuing authorizations with a new ID.

## 4. Existing keys and VPS deployment

To extract public trust from an existing private PEM without replacing it:

```bash
openssl pkey -in configs/keys/staging-lease.private.pem -pubout
```

Deliver the PUBLIC KEY PEM output and its exact key ID to the receiving deployment. If migrating from
an existing inline key, export that same private PEM into the Backend file first;
do not create a replacement identity just to change the storage format.

For VPS Compose, provision private PEMs under `/opt/a2matex/configs/keys` and set
the same five settings in `/opt/a2matex/.env.production`. Compose mounts the host
key directory read-only at `/app/configs/keys` for app, cron and consumer. The
relative Backend path above works because the image working directory is `/app`.
Private keys are provisioned on the host, not copied into images by CI.

The image runs as `node`. Make the directory traversable and PEMs readable by that
container user. For the current official Node image's GID 1000, one provisioning
option on the VPS is group 1000, directory mode 750 and PEM mode 640. Verify the
container user/group for a different image. Missing permissions cause startup
failure; do not make private keys world-readable.

Install public trust in Runtime before enabling Backend signing. Recreate the
application containers after changing their environment. Using the `a2c` alias
from [runbook A8](deployment-runbook.md#a8-seed-dữ-liệu-ban-đầu):

```bash
a2c up -d --no-deps --force-recreate app cron consumer
```

This applies key configuration only and does not run migrations. Other required
Backend application configuration and the execution authorization feature must
already be installed. Restart alone does not update a container's environment.

Startup verifies configuration. A real protected Product run additionally needs
an eligible user/entitlement and a valid installed Release package. These keys
alone do not grant access or make a Release executable.
When rotating, deploy the new public trust first, switch Backend to a new ID, and
retain old signing/private and verification/public keys for the grants they serve.
