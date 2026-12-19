import type { Prisma } from '../../../generated/prisma/client.ts';
import {
  WorkflowRevisionAssetUnsupportedException,
  WorkflowRevisionPayloadTooLargeException,
  WorkflowRevisionSourceIntegrityFailedException,
} from '../workflow-revision.error.ts';
import type {
  LockedWorkflowRevisionDraft,
  WorkflowRevisionNodeDefinition,
} from '../workflow-revision.model.ts';
import {
  extractWorkflowNodeTypes,
  finalizeWorkflowRevisionContentHash,
  hasConsistentNetworkRequirements,
  prepareWorkflowRevisionSourceSnapshot,
  requireAssetFreeWorkflow,
} from '../workflow-revision.util.ts';
import { readFileSync } from 'node:fs';
import { BASIC_NODE_DEFINITIONS } from '../../node-catalog/definitions/basic-node-definitions.ts';
import { WorkflowCompilerService } from '../../workflow-compiler/workflow-compiler.service.ts';

vi.mock('../../workflow-compiler/workflow-compiler.repo.ts', () => ({
  WorkflowCompilerRepo: class WorkflowCompilerRepo {},
}));

function draft(overrides: Partial<LockedWorkflowRevisionDraft> = {}): LockedWorkflowRevisionDraft {
  return {
    version: 3,
    editorGraph: { nodes: [] },
    inputSchema: {},
    validationSummary: {},
    contentHash: 'a'.repeat(64),
    ...overrides,
  };
}

function definition(
  type: string,
  capabilityCodes: string[],
  overrides: Partial<WorkflowRevisionNodeDefinition> = {},
): WorkflowRevisionNodeDefinition {
  return {
    type,
    name: type,
    description: `${type} description`,
    category: 'UTILITY',
    runtimeHandler: type,
    minimumRuntimeVersion: '0.1.0',
    defaultTimeoutMs: 10_000,
    configSchema: {},
    inputSchema: {},
    outputSchema: {},
    outputPorts: {},
    editorHints: {},
    contentHash: 'b'.repeat(64),
    NodeDefinitionCapability: capabilityCodes.map((code) => ({ Capability: { code } })),
    ...overrides,
  };
}

describe('Workflow Revision utilities', () => {
  it('extracts distinct node types in deterministic order', () => {
    expect(
      extractWorkflowNodeTypes({
        nodes: [{ type: 'utility.delay' }, { type: 'android.tap' }, { type: 'utility.delay' }],
      }),
    ).toEqual(['android.tap', 'utility.delay']);
  });

  it('skips malformed graph nodes and a non-array node list', () => {
    expect(
      extractWorkflowNodeTypes({ nodes: [{ id: 'missing-type' }, { type: 'android.tap' }] }),
    ).toEqual(['android.tap']);
    expect(extractWorkflowNodeTypes({ nodes: 'not-an-array' })).toEqual([]);
    expect(extractWorkflowNodeTypes({})).toEqual([]);
  });

  it('rejects asset-bearing workflows and accepts an empty asset list', () => {
    expect(() => requireAssetFreeWorkflow({ nodes: [], assets: [] })).not.toThrow();
    expect(() =>
      requireAssetFreeWorkflow({ nodes: [], assets: [{ alias: 'private-input' }] }),
    ).toThrow(WorkflowRevisionAssetUnsupportedException);
  });

  it('freezes a source snapshot without the two compiled fields', () => {
    const snapshot = prepareWorkflowRevisionSourceSnapshot({
      draft: draft(),
      definitions: [definition('utility.delay', [])],
    });

    expect(Object.keys(snapshot).sort()).toEqual([
      'capabilityManifest',
      'editorGraph',
      'inputSchema',
      'nodeDefinitionManifest',
      'validationSummary',
    ]);
  });

  it('sorts frozen definitions by type and their own capability codes', () => {
    const snapshot = prepareWorkflowRevisionSourceSnapshot({
      draft: draft({
        editorGraph: { nodes: [{ type: 'utility.delay' }, { type: 'android.tap' }] },
      }),
      definitions: [
        definition('utility.delay', ['screen.capture', 'android.control']),
        definition('android.tap', ['android.control', 'android.control']),
      ],
    });

    expect(snapshot.nodeDefinitionManifest).toMatchObject({
      schemaVersion: 1,
      definitions: [
        { type: 'android.tap', capabilityCodes: ['android.control'] },
        { type: 'utility.delay', capabilityCodes: ['android.control', 'screen.capture'] },
      ],
    });
  });

  // The compiler derives requiredCapabilities the same way and the scan compares the two.
  it('derives the capability union in graph order, not lexicographic order', () => {
    const snapshot = prepareWorkflowRevisionSourceSnapshot({
      draft: draft({
        editorGraph: { nodes: [{ type: 'utility.delay' }, { type: 'android.tap' }] },
      }),
      definitions: [
        definition('utility.delay', ['screen.capture']),
        definition('android.tap', ['android.control']),
      ],
    });

    expect(snapshot.capabilityManifest).toEqual({
      schemaVersion: 1,
      capabilities: ['screen.capture', 'android.control'],
    });
  });

  it('ignores a graph node whose type has no frozen definition', () => {
    const snapshot = prepareWorkflowRevisionSourceSnapshot({
      draft: draft({
        editorGraph: { nodes: [{ type: 'android.tap' }, { type: 'utility.unknown' }] },
      }),
      definitions: [definition('android.tap', ['android.control'])],
    });

    expect(snapshot.capabilityManifest).toEqual({
      schemaVersion: 1,
      capabilities: ['android.control'],
    });
  });

  it('enforces the source canonical-content limit', () => {
    const oversizedDescription = 'x'.repeat(2_100_000);

    expect(() =>
      prepareWorkflowRevisionSourceSnapshot({
        draft: draft(),
        definitions: [
          definition('utility.delay', [], { description: oversizedDescription as string }),
        ],
      }),
    ).toThrow(WorkflowRevisionPayloadTooLargeException);
  });

  it('requires every frozen JSON contract to be an object', () => {
    expect(() =>
      prepareWorkflowRevisionSourceSnapshot({
        draft: draft({ inputSchema: [] as Prisma.JsonArray }),
        definitions: [],
      }),
    ).toThrow(WorkflowRevisionSourceIntegrityFailedException);
  });

  describe('finalized content hash', () => {
    const source = () =>
      prepareWorkflowRevisionSourceSnapshot({
        draft: draft(),
        definitions: [definition('utility.delay', [])],
      });

    it('produces the same hash for recursively reordered object keys', () => {
      expect(
        finalizeWorkflowRevisionContentHash({
          source: source(),
          runtimeIr: { z: 1, nested: { b: 2, a: 1 } },
        }),
      ).toBe(
        finalizeWorkflowRevisionContentHash({
          source: source(),
          runtimeIr: { nested: { a: 1, b: 2 }, z: 1 } as Prisma.JsonObject,
        }),
      );
    });

    it('changes when the compiled Runtime IR changes', () => {
      expect(finalizeWorkflowRevisionContentHash({ source: source(), runtimeIr: {} })).not.toBe(
        finalizeWorkflowRevisionContentHash({
          source: source(),
          runtimeIr: { instruction: 'WAIT' },
        }),
      );
    });

    // The source alone fits; only the compiled document pushes the pair over the ceiling.
    it('enforces the limit on the finalized document', () => {
      expect(() =>
        finalizeWorkflowRevisionContentHash({
          source: source(),
          runtimeIr: { padding: 'x'.repeat(2_100_000) },
        }),
      ).toThrow(WorkflowRevisionPayloadTooLargeException);
    });
  });
});

const httpParity = JSON.parse(
  readFileSync(
    new URL('../../workflow-validation/test/fixtures/call-api-parity.json', import.meta.url),
    'utf8',
  ),
);

describe('T33 frozen external-network requirements', () => {
  it('merges origins, preserves upload disclosure and hashes frozen requirements independently of live changes', () => {
    const compiler = new WorkflowCompilerService({} as never);
    const definitions = structuredClone(BASIC_NODE_DEFINITIONS);
    const graph = structuredClone(httpParity.editorGraph);
    const request = graph.nodes[2];
    const second = structuredClone(request);
    second.id = 'upload';
    second.config.body = {
      type: 'MULTIPART',
      fields: [{ name: 'shot', type: 'ARTIFACT', inputKey: 'artifact' }],
      artifactRetention: 'KEEP',
    };
    second.bindings = {
      requestPath: { kind: 'LITERAL', value: '/upload' },
      token: request.bindings.token,
      tagOne: request.bindings.tagOne,
      tagTwo: request.bindings.tagTwo,
      batch: request.bindings.batch,
      artifact: { kind: 'NODE_OUTPUT', nodeId: 'shot', field: 'artifactId' },
    };
    graph.nodes.splice(3, 0, second);
    graph.edges[2].targetNodeId = 'upload';
    graph.edges.push({
      id: 'e4',
      sourceNodeId: 'upload',
      sourcePort: 'success',
      targetNodeId: 'end',
    });
    const frozenDefinitions = definitions.map(({ capabilities, ...fields }) => ({
      ...fields,
      contentHash: 'a'.repeat(64),
      NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
    }));
    const source = prepareWorkflowRevisionSourceSnapshot({
      draft: draft({ editorGraph: graph, inputSchema: httpParity.inputSchema }),
      definitions: frozenDefinitions,
    });
    expect(source.capabilityManifest).toMatchObject({
      networkRequirements: {
        schemaVersion: 1,
        destinations: [{ origin: 'https://api.example.com', uploadsArtifacts: true }],
      },
    });
    const result = compiler.compileWorkflow(source.editorGraph, source.inputSchema, definitions);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.runtimeIr.networkRequirements).toEqual(
      source.capabilityManifest.networkRequirements,
    );
    const before = finalizeWorkflowRevisionContentHash({
      source,
      runtimeIr: result.runtimeIr as unknown as Prisma.JsonObject,
    });
    definitions.find((n) => n.type === 'network.http.request')!.description = 'Later catalog edit';
    expect(
      finalizeWorkflowRevisionContentHash({
        source,
        runtimeIr: result.runtimeIr as unknown as Prisma.JsonObject,
      }),
    ).toBe(before);
    const changed = structuredClone(source);
    (changed.capabilityManifest.networkRequirements as Prisma.JsonObject).schemaVersion = 2;
    expect(
      finalizeWorkflowRevisionContentHash({
        source: changed,
        runtimeIr: result.runtimeIr as unknown as Prisma.JsonObject,
      }),
    ).not.toBe(before);
    const malformed = structuredClone(graph);
    malformed.nodes[2].config.origin = 'not an origin';
    const invalidSource = prepareWorkflowRevisionSourceSnapshot({
      draft: draft({ editorGraph: malformed }),
      definitions: frozenDefinitions,
    });
    expect(invalidSource.editorGraph).toEqual(malformed);
    expect(invalidSource.capabilityManifest).not.toHaveProperty('networkRequirements');
  });
});

// Reuse the delivered compiler fixture, rather than constructing another IR contract.
function networkEvidence() {
  const compiled = new WorkflowCompilerService({} as never).compileWorkflow(
    httpParity.editorGraph,
    httpParity.inputSchema,
    BASIC_NODE_DEFINITIONS,
  );
  if (!compiled.success) throw new Error('Call API parity fixture must compile');
  return {
    runtimeIr: compiled.runtimeIr,
    capabilityManifest: {
      schemaVersion: 1,
      capabilities: compiled.runtimeIr.requiredCapabilities,
      networkRequirements: compiled.runtimeIr.networkRequirements,
    },
  };
}

describe('T40 frozen network consistency', () => {
  it('accepts real compiled evidence without mutation and preserves pre-network documents', () => {
    const evidence = networkEvidence();
    const before = JSON.stringify(evidence);
    expect(hasConsistentNetworkRequirements(evidence.capabilityManifest, evidence.runtimeIr)).toBe(
      true,
    );
    expect(JSON.stringify(evidence)).toBe(before);
    expect(
      hasConsistentNetworkRequirements(
        { capabilities: ['android.device.control'] },
        { nodes: [{ type: 'android.tap' }] },
      ),
    ).toBe(true);
    expect(hasConsistentNetworkRequirements({}, {})).toBe(true);
  });

  it('does not bypass checks when either side alone contains a network hint', () => {
    for (const [manifest, document] of [
      [{ capabilities: ['network.http.request'] }, {}],
      [{}, { requiredCapabilities: ['network.http.request'] }],
      [{}, { nodes: [{ type: 'network.http.request' }] }],
      [{ networkRequirements: null }, {}],
      [{}, { networkRequirements: null }],
    ])
      expect(hasConsistentNetworkRequirements(manifest, document)).toBe(false);
  });

  it('rejects missing, malformed, extra, unsorted and contradictory disclosures or capabilities', () => {
    const { capabilityManifest, runtimeIr } = networkEvidence();
    const valid = capabilityManifest.networkRequirements!;
    for (const requirements of [
      undefined,
      null,
      {},
      { schemaVersion: 1, destinations: [] },
      { ...valid, unexpected: true },
      {
        ...valid,
        destinations: [{ origin: 'https://other.example.com', uploadsArtifacts: false }],
      },
      { ...valid, destinations: [{ ...valid.destinations[0], uploadsArtifacts: true }] },
      { ...valid, destinations: [valid.destinations[0], valid.destinations[0]] },
      {
        ...valid,
        destinations: [
          { origin: 'https://z.example.com', uploadsArtifacts: false },
          valid.destinations[0],
        ],
      },
    ])
      expect(
        hasConsistentNetworkRequirements(
          { ...capabilityManifest, networkRequirements: requirements },
          runtimeIr,
        ),
      ).toBe(false);
    expect(
      hasConsistentNetworkRequirements({ ...capabilityManifest, capabilities: [] }, runtimeIr),
    ).toBe(false);
    expect(
      hasConsistentNetworkRequirements(capabilityManifest, {
        ...runtimeIr,
        requiredCapabilities: [],
      }),
    ).toBe(false);
    expect(
      hasConsistentNetworkRequirements(capabilityManifest, {
        ...runtimeIr,
        networkRequirements: undefined,
      }),
    ).toBe(false);
  });
});

describe('Save Report frozen compilation', () => {
  it('preserves mappings, columns and input schema independently of active definitions', () => {
    const parity = JSON.parse(
      readFileSync(
        new URL('../../workflow-validation/test/fixtures/save-report-parity.json', import.meta.url),
        'utf8',
      ),
    );
    const compiler = new WorkflowCompilerService({} as never);
    const types = extractWorkflowNodeTypes(parity.editorGraph);
    const definitions = BASIC_NODE_DEFINITIONS.filter(({ type }) => types.includes(type)).map(
      ({ capabilities, ...fields }) => ({
        ...structuredClone(fields),
        contentHash: 'b'.repeat(64),
        NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
      }),
    );
    const source = prepareWorkflowRevisionSourceSnapshot({
      draft: draft({ editorGraph: parity.editorGraph, inputSchema: parity.inputSchema }),
      definitions,
    });
    const manifest = source.nodeDefinitionManifest.definitions as unknown as Array<
      Record<string, unknown> & { capabilityCodes: string[] }
    >;
    const frozen = manifest.map(({ contentHash: _contentHash, capabilityCodes, ...fields }) => ({
      ...fields,
      capabilities: capabilityCodes,
    }));
    definitions.find((d) => d.type === 'flow.save_report')!.description =
      'A later active definition';
    const compiled = compiler.compileWorkflow(source.editorGraph, source.inputSchema, frozen);
    expect(compiled.success).toBe(true);
    if (!compiled.success) return;
    expect(compiled.runtimeIr).toEqual(parity.runtimeIr);
    expect(source.inputSchema).toEqual(parity.inputSchema);
    expect(source.capabilityManifest).toEqual({ schemaVersion: 1, capabilities: [] });
    const hash = finalizeWorkflowRevisionContentHash({
      source,
      runtimeIr: compiled.runtimeIr as unknown as Prisma.JsonObject,
    });
    expect(hash).toHaveLength(64);
    expect(JSON.parse(JSON.stringify(compiled.runtimeIr))).toEqual(parity.runtimeIr);
    const altered = structuredClone(compiled.runtimeIr);
    (
      altered.nodes.find((n) => n.type === 'flow.save_report')!.config.fields as Array<{
        name: string;
      }>
    )[0].name = 'Other';
    expect(
      finalizeWorkflowRevisionContentHash({
        source,
        runtimeIr: altered as unknown as Prisma.JsonObject,
      }),
    ).not.toBe(hash);
  });
});

describe('Set Variable frozen compilation', () => {
  it('preserves every operation and assignment-only snapshots without active-catalog reinterpretation', () => {
    const parity = JSON.parse(
      readFileSync(
        new URL(
          '../../workflow-validation/test/fixtures/set-variable-operations-parity.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    const compiler = new WorkflowCompilerService({} as never);
    for (const fixture of parity.cases.filter((item: { valid: boolean }) => item.valid)) {
      const graph = structuredClone(parity.editorGraph);
      graph.nodes = graph.nodes.map((node: { id: string }) => ({
        ...node,
        ...fixture.nodeOverrides?.[node.id],
      }));
      const definitions = BASIC_NODE_DEFINITIONS.filter(({ type }) =>
        extractWorkflowNodeTypes(graph).includes(type),
      ).map(({ capabilities, ...fields }) => ({
        ...structuredClone(fields),
        ...structuredClone(fixture.definitionOverrides?.[fields.type] ?? {}),
        contentHash: 'b'.repeat(64),
        NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
      }));
      const source = prepareWorkflowRevisionSourceSnapshot({
        draft: draft({ editorGraph: graph, inputSchema: parity.inputSchema }),
        definitions,
      });
      const manifest = source.nodeDefinitionManifest.definitions as unknown as Array<
        Record<string, unknown> & { capabilityCodes: string[] }
      >;
      const frozen = manifest.map(({ contentHash: _contentHash, capabilityCodes, ...fields }) => ({
        ...fields,
        capabilities: capabilityCodes,
      }));
      definitions.find((d) => d.type === 'flow.set_variable')!.description =
        'Changed after freezing';
      const compiled = compiler.compileWorkflow(source.editorGraph, source.inputSchema, frozen);
      expect(compiled.success, fixture.name).toBe(true);
      if (!compiled.success) continue;
      expect(compiled.runtimeIr.minimumRuntimeVersion).toBe(fixture.expectedMinimumRuntimeVersion);
      expect(compiled.runtimeIr.nodes.filter(({ type }) => type === 'flow.set_variable')).toEqual(
        fixture.expectedVariableNodes,
      );
      expect(
        finalizeWorkflowRevisionContentHash({
          source,
          runtimeIr: compiled.runtimeIr as unknown as Prisma.JsonObject,
        }),
      ).toHaveLength(64);
      expect(source.capabilityManifest).toEqual({ schemaVersion: 1, capabilities: [] });
    }
  });
});
