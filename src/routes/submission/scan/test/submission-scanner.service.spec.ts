import { readFileSync } from 'node:fs';
import type { KeyService } from '../../../../shared/services/key.service.ts';
import { ProductReleasePackageService } from '../../../product-release/services/product-release-package.service.ts';
import type { BuildPackageInput } from '../../../product-release/types/product-release-package.types.ts';
import type { Prisma } from '../../../../generated/prisma/client.ts';
import { NodeCategory } from '../../../node-catalog/node-catalog.constant.ts';
import { BASIC_NODE_DEFINITIONS } from '../../../node-catalog/definitions/basic-node-definitions.ts';
import { sha256Hex } from '../../../node-catalog/node-catalog.util.ts';
import { SubmissionFindingCode } from '../../../../shared/constants/submission.constant.ts';
import {
  finalizeWorkflowRevisionContentHash,
  prepareWorkflowRevisionSourceSnapshot,
} from '../../../workflow-revision/workflow-revision.util.ts';
import type { WorkflowRevisionNodeDefinition } from '../../../workflow-revision/workflow-revision.model.ts';
import { WorkflowCompilerService } from '../../../workflow-compiler/workflow-compiler.service.ts';
import type { ScanTarget } from '../../submission.repo.ts';
import { SubmissionScannerService } from '../submission-scanner.service.ts';
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
vi.mock('../../../workflow-compiler/workflow-compiler.repo.ts', () => ({
  WorkflowCompilerRepo: class WorkflowCompilerRepo {},
}));

vi.mock('../../../../shared/services/key.service.ts', () => ({
  KeyService: class KeyService {},
}));

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const PRODUCT_ID = '22222222-2222-4222-8222-222222222222';
const PUBLISHER_ID = '33333333-3333-4333-8333-333333333333';
const REVISION_ID = '44444444-4444-4444-8444-444444444444';
const STATIC_ID = '55555555-5555-4555-8555-555555555555';

function nodeDefinition(
  type: string,
  overrides: Partial<WorkflowRevisionNodeDefinition> = {},
): WorkflowRevisionNodeDefinition {
  return {
    type,
    name: type,
    description: `${type} description`,
    category: NodeCategory.FLOW,
    runtimeHandler: type,
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: 1_000,
    configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    outputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    outputPorts: { ports: ['success'] },
    editorHints: {},
    contentHash: 'b'.repeat(64),
    NodeDefinitionCapability: [],
    ...overrides,
  };
}

const DEFINITIONS = [
  nodeDefinition('flow.start'),
  nodeDefinition('flow.end', { outputPorts: { ports: [] } }),
  nodeDefinition('android.launch_app', {
    category: NodeCategory.ANDROID,
    defaultTimeoutMs: 30_000,
    configSchema: {
      type: 'object',
      properties: { packageName: { type: 'string' } },
      required: ['packageName'],
      additionalProperties: false,
    },
    outputPorts: { ports: ['success', 'error'] },
    NodeDefinitionCapability: [{ Capability: { code: 'android.device.control' } }],
  }),
];

function editorGraph() {
  const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({
    id,
    type,
    config,
    bindings: {},
    errorPolicy: 'STOP',
    editor: { x: 0, y: 0 },
  });
  return {
    schemaVersion: 1,
    entryNodeId: 'start',
    nodes: [
      node('start', 'flow.start'),
      node('launch', 'android.launch_app', { packageName: 'com.example.app' }),
      node('end', 'flow.end'),
    ],
    edges: [
      { id: 'e1', sourceNodeId: 'start', sourcePort: 'success', targetNodeId: 'launch' },
      { id: 'e2', sourceNodeId: 'launch', sourcePort: 'success', targetNodeId: 'end' },
    ],
  };
}

function inputSchema() {
  return { type: 'object', properties: {}, required: [], additionalProperties: false };
}

function source(graph: Record<string, unknown> = editorGraph()) {
  return prepareWorkflowRevisionSourceSnapshot({
    draft: {
      version: 1,
      editorGraph: graph as Prisma.JsonObject,
      inputSchema: inputSchema(),
      validationSummary: {},
      contentHash: 'a'.repeat(64),
    },
    definitions: DEFINITIONS,
  });
}

function target(overrides: Partial<ScanTarget['WorkflowRevision']> = {}): ScanTarget {
  const frozen = source();
  return {
    id: '66666666-6666-4666-8666-666666666666',
    productId: PRODUCT_ID,
    number: 1,
    status: 'PENDING_SCAN',
    scanAttempt: 1,
    scanStatus: 'RUNNING',
    productSnapshot: {
      schemaVersion: 1,
      productId: PRODUCT_ID,
      publisherAccountId: PUBLISHER_ID,
      projectId: PROJECT_ID,
      name: 'Product',
      slug: 'product',
      shortDescription: 'short',
      description: 'description',
      usageInstructions: null,
      media: [{ id: STATIC_ID, staticId: STATIC_ID, type: 'ICON', sortOrder: 0, altText: null }],
    },
    releaseRequest: {
      schemaVersion: 1,
      version: '1.0.0',
      changelog: 'first',
      minimumLauncherVersion: '1.0.0',
      minimumRuntimeVersion: '1.0.0',
    },
    reviewContext: {
      schemaVersion: 1,
      purpose: 'purpose',
      testInstructions: 'run it',
      knownLimitations: [],
    },
    WorkflowRevision: {
      id: REVISION_ID,
      projectId: PROJECT_ID,
      sourceDraftVersion: 1,
      sourceDraftContentHash: 'a'.repeat(64),
      contentHash: null,
      runtimeIr: null,
      ...frozen,
      ...overrides,
    },
  } as unknown as ScanTarget;
}

describe('SubmissionScannerService', () => {
  const compiler = new WorkflowCompilerService({} as never);
  const validateWorkflow = vi.spyOn(compiler, 'validateWorkflow');
  const compileValidatedWorkflow = vi.spyOn(compiler, 'compileValidatedWorkflow');
  const compileProjectDraft = vi.spyOn(compiler, 'compileProjectDraft');
  let scanner: SubmissionScannerService;

  beforeEach(() => {
    validateWorkflow.mockClear();
    compileValidatedWorkflow.mockClear();
    compileProjectDraft.mockClear();
    scanner = new SubmissionScannerService(compiler);
  });

  it('compiles the frozen source once and returns the document to finalize', () => {
    const outcome = scanner.scan(target());

    expect(outcome.result.summary.errors).toBe(0);
    expect(outcome.result.summary.totalRules).toBe(5);
    expect(outcome.scanStatus).toBe('PASSED');
    expect(outcome.compilation).not.toBeNull();
    expect(outcome.compilation?.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(compileValidatedWorkflow).toHaveBeenCalledTimes(1);
  });

  it('preserves frozen publisher messages through hashing and the encrypted-package handoff', async () => {
    const graph = editorGraph();
    const messages = { success: 'Đã gửi lệnh mở ứng dụng', failure: 'Unable to open app' };
    Object.assign(graph.nodes[1], { messages });
    const frozen = source(structuredClone(graph));
    const submission = target({ ...frozen });
    messages.success = 'Changed live draft';
    const outcome = scanner.scan(submission);
    expect(outcome.scanStatus).toBe('PASSED');
    const compiled = outcome.compilation!;
    expect(compiled.runtimeIr).toMatchObject({
      minimumRuntimeVersion: '0.3.0',
      nodes: expect.arrayContaining([
        expect.objectContaining({
          id: 'launch',
          messages: { success: 'Đã gửi lệnh mở ứng dụng', failure: 'Unable to open app' },
        }),
      ]),
    });
    expect(compiled.contentHash).toBe(
      finalizeWorkflowRevisionContentHash({
        source: frozen,
        runtimeIr: compiled.runtimeIr as Prisma.JsonObject,
      }),
    );
    expect(scanner.scan(submission).compilation).toEqual(compiled);
    const changed = scanner.scan(target({ ...source(graph) }));
    expect(changed.compilation!.contentHash).not.toBe(compiled.contentHash);
    expect(compileProjectDraft).not.toHaveBeenCalled();

    // Capture the actual encryption input without loading application secrets or a live key service.
    const encrypt = vi.fn().mockResolvedValue({
      ciphertext: Buffer.from('controlled encrypted workflow'),
      nonce: Buffer.alloc(12),
    });
    const keyService = {
      generate: vi
        .fn()
        .mockReturnValue({ wrappedKey: Buffer.alloc(48), keyNonce: Buffer.alloc(12) }),
      withKey: vi.fn(
        async (
          _id: string,
          _wrapped: Buffer,
          _nonce: Buffer,
          operation: (key: Buffer) => Promise<unknown>,
        ) => operation(Buffer.alloc(32)),
      ),
      encrypt,
    };
    const packageService = new ProductReleasePackageService(keyService as unknown as KeyService);
    const result = await packageService.buildPackage({
      productId: PRODUCT_ID,
      releaseId: REVISION_ID,
      version: '1.0.0',
      minimumLauncherVersion: '0.1.0',
      minimumRuntimeVersion: '0.3.0',
      inputSchema: frozen.inputSchema,
      runtimeIr: compiled.runtimeIr as unknown as BuildPackageInput['runtimeIr'],
    });
    expect(encrypt).toHaveBeenCalledTimes(1);
    const encryptedInput = JSON.parse((encrypt.mock.calls[0][0] as Buffer).toString('utf8'));
    expect(encryptedInput).toEqual(compiled.runtimeIr);
    expect(result.packageBuffer.includes(Buffer.from('Đã gửi lệnh mở ứng dụng'))).toBe(false);
    expect(result.packageBuffer.includes(Buffer.from('messages.json'))).toBe(false);
    // Standard ZIP end record contains the entry count; this package has no ZIP comment.
    expect(result.packageBuffer.readUInt16LE(result.packageBuffer.length - 12)).toBe(3);
    expect(result.packageBuffer.includes(Buffer.from('workflow.enc'))).toBe(true);
  });

  it('preserves frozen post-delay and seals the compiled policy without consulting a live draft', () => {
    const graph = editorGraph();
    Object.assign(graph.nodes[1], { postDelayMs: 1000 });
    const frozen = source(structuredClone(graph));
    const submission = target({ ...frozen });
    // Mutating the author's current graph cannot replace the already frozen policy.
    Object.assign(graph.nodes[1], { postDelayMs: 2000 });
    const outcome = scanner.scan(submission);
    expect(outcome.scanStatus).toBe('PASSED');
    const ir = outcome.compilation!.runtimeIr;
    expect(ir).toMatchObject({ minimumRuntimeVersion: '0.3.0' });
    expect(ir.nodes).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'launch', postDelayMs: 1000 })]),
    );
    expect(outcome.compilation!.contentHash).toBe(
      finalizeWorkflowRevisionContentHash({ source: frozen, runtimeIr: ir as Prisma.JsonObject }),
    );
    const unchanged = scanner.scan(target());
    expect(outcome.compilation!.contentHash).not.toBe(unchanged.compilation!.contentHash);
    expect(compileValidatedWorkflow).toHaveBeenCalledTimes(2);
    expect(compileProjectDraft).not.toHaveBeenCalled();
  });

  // A retry must not change its answer when a node type is deactivated afterwards.
  it('passes the frozen definitions to the compiler, converted to the catalog contract', () => {
    scanner.scan(target());

    const [graph, schema, definitions] = validateWorkflow.mock.calls[0] as [
      unknown,
      unknown,
      { type: string; capabilities: string[] }[],
    ];
    expect(graph).toEqual(editorGraph());
    expect(schema).toEqual(inputSchema());
    expect(definitions.map(({ type }) => type).sort()).toEqual([
      'android.launch_app',
      'flow.end',
      'flow.start',
    ]);
    expect(definitions.find(({ type }) => type === 'android.launch_app')?.capabilities).toEqual([
      'android.device.control',
    ]);
    expect(definitions.every((definition) => !('capabilityCodes' in definition))).toBe(true);
    expect(definitions.every((definition) => !('contentHash' in definition))).toBe(true);
  });

  it('writes a hash that matches the one derived from the frozen source and compiled IR', () => {
    const outcome = scanner.scan(target());
    const compiled = compileValidatedWorkflow.mock.results[0]?.value as { runtimeIr: unknown };

    expect(outcome.compilation?.contentHash).toBe(
      finalizeWorkflowRevisionContentHash({
        source: source(),
        runtimeIr: compiled.runtimeIr as never,
      }),
    );
  });

  it('reports invalid publisher content as findings and leaves nothing to finalize', () => {
    const broken = editorGraph();
    broken.edges = [];

    const outcome = scanner.scan(target({ ...source(broken) }));

    expect(outcome.result.summary.errors).toBeGreaterThan(0);
    expect(outcome.scanStatus).toBe('FAILED_VALIDATION');
    expect(outcome.result.summary.totalRules).toBe(4);
    expect(compileValidatedWorkflow).not.toHaveBeenCalled();
    expect(outcome.compilation).toBeNull();
    expect(outcome.result.findings.some((finding) => finding.code === 'EDITOR_GRAPH_INVALID')).toBe(
      true,
    );
  });

  it('does not call the compiler when a frozen document is not an object', () => {
    const outcome = scanner.scan(target({ inputSchema: [] as never }));

    expect(compileValidatedWorkflow).not.toHaveBeenCalled();
    expect(outcome.compilation).toBeNull();
    expect(
      outcome.result.findings.some(
        (finding) => finding.code === SubmissionFindingCode.REVISION_CONTENT_INVALID,
      ),
    ).toBe(true);
  });

  it('stops on snapshot errors before workflow validation or compilation', () => {
    const submission = target();
    submission.productSnapshot = { ...(submission.productSnapshot as object), name: '' };

    const outcome = scanner.scan(submission);

    expect(outcome.scanStatus).toBe('FAILED_VALIDATION');
    expect(outcome.result.summary).toMatchObject({ totalRules: 3, passed: 2, errors: 1 });
    expect(validateWorkflow).not.toHaveBeenCalled();
    expect(compileValidatedWorkflow).not.toHaveBeenCalled();
    expect(outcome.compilation).toBeNull();
  });

  it('retains earlier warnings when compilation returns deterministic diagnostics', () => {
    const submission = target();
    submission.productSnapshot = { ...(submission.productSnapshot as object), schemaVersion: 2 };
    compileValidatedWorkflow.mockReturnValueOnce({
      success: false,
      validation: {
        status: 'INVALID',
        errors: [{ code: 'RUNTIME_IR_PAYLOAD_TOO_LARGE', message: 'IR is too large', path: [] }],
        warnings: [],
        truncated: false,
      },
    });

    const outcome = scanner.scan(submission);

    expect(outcome.scanStatus).toBe('FAILED_COMPILATION');
    expect(outcome.result.summary).toMatchObject({
      totalRules: 5,
      passed: 4,
      warnings: 1,
      errors: 1,
    });
    expect(outcome.compilation).toBeNull();
    expect(validateWorkflow).toHaveBeenCalledTimes(1);
    expect(compileValidatedWorkflow).toHaveBeenCalledTimes(1);
  });

  it('propagates unexpected compiler exceptions for technical recovery', () => {
    const failure = new TypeError('compiler defect');
    compileValidatedWorkflow.mockImplementationOnce(() => {
      throw failure;
    });

    expect(() => scanner.scan(target())).toThrow(failure);
  });

  it('flags a revision holding only one of its two compiled fields', () => {
    const outcome = scanner.scan(target({ contentHash: 'c'.repeat(64) }));

    expect(
      outcome.result.findings.some(
        (finding) => finding.code === SubmissionFindingCode.REVISION_COMPILATION_STATE_INVALID,
      ),
    ).toBe(true);
    expect(outcome.compilation).toBeNull();
  });

  it('reports a capability manifest that disagrees with the compiled document', () => {
    const frozen = source();
    const outcome = scanner.scan(
      target({
        capabilityManifest: { ...frozen.capabilityManifest, capabilities: ['storage.write'] },
      }),
    );

    expect(
      outcome.result.findings.some(
        (finding) => finding.code === SubmissionFindingCode.RUNTIME_IR_CAPABILITY_MISMATCH,
      ),
    ).toBe(true);
    expect(outcome.compilation).toBeNull();
  });

  it('reports a malformed source draft hash', () => {
    const outcome = scanner.scan(target({ sourceDraftContentHash: 'not-a-digest' }));

    expect(
      outcome.result.findings.some(
        (finding) => finding.code === SubmissionFindingCode.REVISION_CONTENT_INVALID,
      ),
    ).toBe(true);
  });

  // Determinism is the whole reason the manifest is frozen. This definition's timeout is a
  // value no catalog row carries, so the assertion fails the moment anything reads the live
  // Node Catalog instead of the revision.
  it('compiles against the frozen definition, not the live Node Catalog', () => {
    const frozen = prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: editorGraph() as Prisma.JsonObject,
        inputSchema: inputSchema(),
        validationSummary: {},
        contentHash: 'a'.repeat(64),
      },
      definitions: DEFINITIONS.map((definition) =>
        definition.type === 'android.launch_app'
          ? { ...definition, defaultTimeoutMs: 12_345 }
          : definition,
      ),
    });

    const outcome = scanner.scan(target({ ...frozen }));
    const compiled = compileValidatedWorkflow.mock.results[0]?.value as {
      runtimeIr: { nodes: { id: string; timeoutMs: number }[] };
    };

    expect(outcome.result.summary.errors).toBe(0);
    expect(compiled.runtimeIr.nodes.find(({ id }) => id === 'launch')?.timeoutMs).toBe(12_345);
  });

  it('compiles a controlled loop from frozen source with the core Runtime floor', () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL('../../../workflow-validation/test/fixtures/loop-parity.json', import.meta.url),
        'utf8',
      ),
    ) as { editorGraph: Prisma.JsonObject; inputSchema: Prisma.JsonObject };
    const frozen = prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: fixture.editorGraph,
        inputSchema: fixture.inputSchema,
        validationSummary: {},
        contentHash: 'a'.repeat(64),
      },
      definitions: BASIC_NODE_DEFINITIONS.filter(({ type }) =>
        ['flow.start', 'flow.switch', 'flow.delay', 'flow.end'].includes(type),
      ).map(({ capabilities, ...definition }) =>
        nodeDefinition(definition.type, {
          ...definition,
          ...(definition.type === 'flow.delay' ? { defaultTimeoutMs: 12_345 } : {}),
          contentHash: sha256Hex(definition),
          NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
        }),
      ),
    });
    const stored = structuredClone(frozen);
    fixture.editorGraph.edges = []; // A later draft must not alter frozen compilation.
    const outcome = scanner.scan(target({ ...stored }));
    const compiled = compileValidatedWorkflow.mock.results[0]?.value as {
      success: boolean;
      runtimeIr: {
        minimumRuntimeVersion: string;
        edges: unknown[];
        nodes: { id: string; timeoutMs: number }[];
      };
    };
    expect(outcome.result.summary.errors).toBe(0);
    expect(outcome.compilation).not.toBeNull();
    expect(compiled.success).toBe(true);
    expect(compiled.runtimeIr.minimumRuntimeVersion).toBe('0.2.0');
    expect(compiled.runtimeIr.edges).toHaveLength(4);
    expect(compiled.runtimeIr.nodes.find(({ id }) => id === 'body')?.timeoutMs).toBe(12_345);
  });

  it('compiles a frozen Key Event with its exact enum selection and Runtime requirement', () => {
    const definition = BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'android.key_event')!;
    const { capabilities, ...fields } = definition;
    const graph = editorGraph();
    graph.nodes[1].type = definition.type;
    graph.nodes[1].config = { keyCode: 'KEYCODE_SEARCH' };
    const frozen = prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: graph as Prisma.JsonObject,
        inputSchema: inputSchema(),
        validationSummary: {},
        contentHash: 'a'.repeat(64),
      },
      definitions: [
        DEFINITIONS[0],
        DEFINITIONS[1],
        nodeDefinition(definition.type, {
          ...fields,
          contentHash: sha256Hex(definition),
          NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
        }),
      ],
    });
    // Model the independently serialized snapshot read back from the database.
    const stored = structuredClone(frozen);
    // A later draft edit must not change what this submission compiles.
    graph.nodes[1].config = { keyCode: 'KEYCODE_HOME' };
    const outcome = scanner.scan(target({ ...stored }));
    expect(outcome.scanStatus).toBe('PASSED');
    expect(outcome.result.summary.errors).toBe(0);
    expect(compileValidatedWorkflow).toHaveBeenCalledTimes(1);
    const compiled = compileValidatedWorkflow.mock.results[0]?.value as {
      runtimeIr: {
        minimumRuntimeVersion: string;
        nodes: { id: string; config: unknown; inputs: unknown }[];
      };
    };
    expect(compiled.runtimeIr.minimumRuntimeVersion).toBe('0.1.1');
    expect(compiled.runtimeIr.nodes.find(({ id }) => id === 'launch')).toMatchObject({
      config: { keyCode: 'KEYCODE_SEARCH' },
      inputs: {},
    });
  });

  // Source and compiled document each fit; the two together do not.
  it('reports a finalized document over the revision limit as a finding, not a failure', () => {
    const logDefinition = nodeDefinition('utility.log', {
      category: NodeCategory.UTILITY,
      configSchema: {
        type: 'object',
        properties: { message: { type: 'string' } },
        required: ['message'],
        additionalProperties: false,
      },
      outputPorts: { ports: ['success'] },
    });
    const graph = editorGraph();
    graph.nodes[1] = {
      id: 'launch',
      type: 'utility.log',
      config: { message: 'x'.repeat(900_000) },
      bindings: {},
      errorPolicy: 'STOP',
      editor: { x: 0, y: 0 },
    };
    const frozen = prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: graph as Prisma.JsonObject,
        inputSchema: inputSchema(),
        validationSummary: { notes: 'y'.repeat(400_000) },
        contentHash: 'a'.repeat(64),
      },
      definitions: [DEFINITIONS[0] as never, DEFINITIONS[1] as never, logDefinition],
    });

    const outcome = scanner.scan(target({ ...frozen }));

    expect(outcome.compilation).toBeNull();
    expect(outcome.scanStatus).toBe('FAILED_COMPILATION');
    expect(
      outcome.result.findings.some(
        (finding) => finding.code === SubmissionFindingCode.RUNTIME_IR_COMPILATION_FAILED,
      ),
    ).toBe(true);
  });

  it('reports a frozen Editor Graph over the 1 MiB engine limit without compiling', () => {
    const padded = editorGraph();
    padded.nodes[1] = {
      id: 'launch',
      type: 'android.launch_app',
      config: { packageName: 'com.example.app', note: 'x'.repeat(1_100_000) },
      bindings: {},
      errorPolicy: 'STOP',
      editor: { x: 0, y: 0 },
    };

    const outcome = scanner.scan(target({ ...source(padded) }));

    expect(compileValidatedWorkflow).not.toHaveBeenCalled();
    expect(outcome.compilation).toBeNull();
    expect(
      outcome.result.findings.some(
        (finding) => finding.code === SubmissionFindingCode.EDITOR_GRAPH_INVALID,
      ),
    ).toBe(true);
  });

  it('reports a node type with no frozen definition as a finding', () => {
    const frozen = source();
    const definitions = (
      frozen.nodeDefinitionManifest as { definitions: { type: string }[] }
    ).definitions.filter(({ type }) => type !== 'android.launch_app');

    const outcome = scanner.scan(
      target({ nodeDefinitionManifest: { ...frozen.nodeDefinitionManifest, definitions } }),
    );

    expect(compileValidatedWorkflow).not.toHaveBeenCalled();
    expect(outcome.compilation).toBeNull();
    const finding = outcome.result.findings.find(
      (item) => item.code === SubmissionFindingCode.NODE_DEFINITION_MISSING,
    );
    expect(finding?.details).toEqual({ nodeTypes: ['android.launch_app'], count: 1 });
  });

  it('reports a frozen manifest with no definition at all', () => {
    const frozen = source();

    const outcome = scanner.scan(
      target({ nodeDefinitionManifest: { ...frozen.nodeDefinitionManifest, definitions: [] } }),
    );

    expect(compileValidatedWorkflow).not.toHaveBeenCalled();
    expect(
      outcome.result.findings.some(
        (item) => item.code === SubmissionFindingCode.NODE_DEFINITION_MISSING,
      ),
    ).toBe(true);
  });

  it('still treats an unreadable frozen manifest as a technical failure', () => {
    const frozen = source();

    expect(() =>
      scanner.scan(
        target({ nodeDefinitionManifest: { ...frozen.nodeDefinitionManifest, definitions: 'x' } }),
      ),
    ).toThrow();
  });

  describe('a revision an earlier attempt already finalized', () => {
    function finalized(
      overrides: {
        contentHash?: string;
        storedRuntimeIr?: (runtimeIr: Record<string, unknown>) => Record<string, unknown>;
      } = {},
    ) {
      const frozen = source();
      const compiled = new WorkflowCompilerService({} as never).compileWorkflow(
        frozen.editorGraph,
        frozen.inputSchema,
        (
          frozen.nodeDefinitionManifest as { definitions: Record<string, unknown>[] }
        ).definitions.map(({ capabilityCodes, contentHash: _hash, ...rest }) => ({
          ...rest,
          capabilities: capabilityCodes,
        })),
      );
      if (!compiled.success) {
        throw new Error('fixture workflow must compile');
      }
      const storedRuntimeIr = overrides.storedRuntimeIr
        ? overrides.storedRuntimeIr(compiled.runtimeIr as unknown as Record<string, unknown>)
        : (compiled.runtimeIr as unknown as Record<string, unknown>);

      return target({
        runtimeIr: storedRuntimeIr as never,
        contentHash:
          overrides.contentHash ??
          finalizeWorkflowRevisionContentHash({
            source: frozen,
            runtimeIr: storedRuntimeIr as never,
          }),
      });
    }

    it('converges on the stored value without offering a second write', () => {
      const outcome = scanner.scan(finalized());

      expect(outcome.result.summary.errors).toBe(0);
      expect(outcome.compilation).toBeNull();
    });

    // Unreachable through the application: an operator problem, not a Publisher verdict.
    it('throws when the stored hash does not seal what the row stores', () => {
      expect(() => scanner.scan(finalized({ contentHash: 'd'.repeat(64) }))).toThrow();
    });

    // The pair seals itself, so only recompiling reveals the drift: a separate path.
    it('throws when recompilation does not reproduce the stored document', () => {
      expect(() =>
        scanner.scan(
          finalized({
            storedRuntimeIr: (runtimeIr) => ({ ...runtimeIr, minimumRuntimeVersion: '9.9.9' }),
          }),
        ),
      ).toThrow();
    });
  });
});

const httpParity = JSON.parse(
  readFileSync(
    new URL('../../../workflow-validation/test/fixtures/call-api-parity.json', import.meta.url),
    'utf8',
  ),
);

// Read the real in-memory ZIP directory; no artifact/file fetch or ZIP dependency needed.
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

describe('T33 Call API encrypted-package handoff', () => {
  it('preserves requirements and exact typed templates in AES-GCM/ZIP, and rejects tampering before crypto', async () => {
    const compiler = new WorkflowCompilerService({} as never);
    const result = compiler.compileWorkflow(
      httpParity.editorGraph,
      httpParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    const key = Buffer.alloc(32, 7),
      nonce = Buffer.alloc(12, 8);
    const encrypt = vi.fn(async (plaintext: Buffer) => {
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      return {
        ciphertext: Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]),
        nonce,
      };
    });
    const keys = {
      generate: vi.fn(() => ({ wrappedKey: Buffer.alloc(48), keyNonce: Buffer.alloc(12) })),
      withKey: vi.fn(
        async (
          _id: string,
          _wrapped: Buffer,
          _nonce: Buffer,
          operation: (key: Buffer) => Promise<unknown>,
        ) => operation(key),
      ),
      encrypt,
    };
    const service = new ProductReleasePackageService(keys as unknown as KeyService);
    const input: BuildPackageInput = {
      productId: PRODUCT_ID,
      releaseId: REVISION_ID,
      version: '1.0.0',
      minimumLauncherVersion: '0.1.0',
      minimumRuntimeVersion: '0.4.0',
      runtimeIr: result.runtimeIr as unknown as BuildPackageInput['runtimeIr'],
      inputSchema: httpParity.inputSchema,
    };
    const built = await service.buildPackage(input);
    const entries = packageEntries(built.packageBuffer);
    expect([...entries.keys()]).toEqual(['manifest.json', 'workflow.enc', 'input-schema.json']);
    const manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8'));
    expect(manifest.networkRequirements).toEqual(result.runtimeIr.networkRequirements);
    expect(manifest.workflow.sha256).toBe(
      createHash('sha256').update(entries.get('workflow.enc')!).digest('hex'),
    );
    const ciphertext = entries.get('workflow.enc')!,
      decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(ciphertext.subarray(-16));
    const plaintext = Buffer.concat([
      decipher.update(ciphertext.subarray(0, -16)),
      decipher.final(),
    ]);
    expect(JSON.parse(plaintext.toString('utf8'))).toEqual(result.runtimeIr);
    expect(built.packageHash).toBe(createHash('sha256').update(built.packageBuffer).digest('hex'));
    const tampered = structuredClone(input);
    tampered.runtimeIr.networkRequirements!.destinations[0].uploadsArtifacts = true;
    await expect(service.buildPackage(tampered)).rejects.toThrow();
    const lowerVersion = structuredClone(input);
    lowerVersion.minimumRuntimeVersion = '0.1.0';
    await expect(service.buildPackage(lowerVersion)).rejects.toThrow();
    expect(encrypt).toHaveBeenCalledTimes(1);
    expect(manifest).not.toHaveProperty('headers');
    expect(manifest).not.toHaveProperty('bindings');
  });
});

describe('T40 frozen network scan gate', () => {
  function frozenNetworkSource() {
    return prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: httpParity.editorGraph,
        inputSchema: httpParity.inputSchema,
        validationSummary: {},
        contentHash: 'a'.repeat(64),
      },
      definitions: BASIC_NODE_DEFINITIONS.map(({ capabilities, ...fields }) => ({
        ...fields,
        contentHash: 'b'.repeat(64),
        NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
      })),
    });
  }

  it('finalizes valid network evidence without making a configured request', () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('No configured HTTP requests during scanning'));
    try {
      const scanner = new SubmissionScannerService(new WorkflowCompilerService({} as never));
      const frozen = frozenNetworkSource();
      const outcome = scanner.scan(target(frozen));
      expect(outcome.scanStatus).toBe('PASSED');
      expect(outcome.compilation).not.toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });

  it('reports disclosure mismatch as failed compilation without finalizing, preserving finalized hash corruption handling', () => {
    const scanner = new SubmissionScannerService(new WorkflowCompilerService({} as never));
    const frozen = frozenNetworkSource();
    const valid = scanner.scan(target(frozen));
    const changed = structuredClone(frozen);
    changed.capabilityManifest.networkRequirements = {
      schemaVersion: 1,
      destinations: [{ origin: 'https://other.example.com', uploadsArtifacts: true }],
    };
    const outcome = scanner.scan(target(changed));
    expect(outcome.scanStatus).toBe('FAILED_COMPILATION');
    expect(outcome.compilation).toBeNull();
    expect(outcome.result.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: SubmissionFindingCode.RUNTIME_IR_CAPABILITY_MISMATCH,
          message: 'Frozen external network requirements do not match the compiled workflow',
        }),
      ]),
    );
    expect(JSON.stringify(outcome.result)).not.toContain('https://other.example.com');
    expect(() =>
      scanner.scan(
        target({
          ...changed,
          runtimeIr: valid.compilation!.runtimeIr as Prisma.JsonObject,
          contentHash: valid.compilation!.contentHash,
        }),
      ),
    ).toThrow('Finalized Workflow Revision does not match its recorded hash');
  });
});
