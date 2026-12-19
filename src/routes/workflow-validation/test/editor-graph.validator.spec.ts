import dns from 'node:dns';
import childProcess from 'node:child_process';
import type { Prisma } from '../../../generated/prisma/client.ts';
import { sha256Hex } from '../../node-catalog/node-catalog.util.ts';
import {
  prepareWorkflowRevisionSourceSnapshot,
  finalizeWorkflowRevisionContentHash,
} from '../../workflow-revision/workflow-revision.util.ts';
import fs from 'node:fs';
import path from 'node:path';
import { ANDROID_NODE_DEFINITIONS } from '../../node-catalog/definitions/android-node-definitions.ts';
import { BASIC_NODE_DEFINITIONS } from '../../node-catalog/definitions/basic-node-definitions.ts';
import { AndroidKeyCode } from '../../node-catalog/node-catalog.constant.ts';
import type { WorkflowCompilerRepo } from '../../workflow-compiler/workflow-compiler.repo.ts';
import { WorkflowCompilerService } from '../../workflow-compiler/workflow-compiler.service.ts';
import type { RuntimeIrType } from '../../workflow-compiler/workflow-compiler.model.ts';
import type { NodeDefinitionType } from '../../node-catalog/node-definition.model.ts';
import {
  SetVariableConfigContract,
  setVariableInputs,
} from '../../node-catalog/set-variable.model.ts';
import {
  EDITOR_GRAPH_MAX_DIAGNOSTICS,
  EDITOR_GRAPH_MAX_EDGES,
  EDITOR_GRAPH_MAX_NODES,
  WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES,
  WorkflowBindingKind,
} from '../../../shared/constants/workflow-validation.constant.ts';
import {
  buildValidationOutput,
  validateEditorGraphCatalog,
  validateEditorGraphTopology,
} from '../validator/editor-graph.validator.ts';
import {
  EditorGraph,
  type EditorGraphType,
  type WorkflowValidationOutputType,
} from '../workflow-validation.model.ts';
import type { WorkflowNodeDefinitionType } from '../workflow-validation.model.ts';
import { RuntimeIr } from '../../workflow-compiler/workflow-compiler.model.ts';
vi.mock('../../workflow-compiler/workflow-compiler.repo.ts', () => ({
  WorkflowCompilerRepo: class WorkflowCompilerRepo {},
}));

const variableParity = JSON.parse(
  fs.readFileSync(
    new URL('./fixtures/set-variable-operations-parity.json', import.meta.url),
    'utf8',
  ),
) as {
  editorGraph: EditorGraphType;
  inputSchema: unknown;
  runtimeIr: RuntimeIrType;
  resolvedCases: Array<{
    name: string;
    config: unknown;
    inputs: Record<string, string | number | boolean>;
    expectedValue?: unknown;
    expectedError?: string;
  }>;
  cases: Array<{
    name: string;
    valid: boolean;
    nodeOverrides?: Record<string, Partial<EditorGraphType['nodes'][number]>>;
    definitionOverrides?: Record<string, Partial<NodeDefinitionType>>;
    validation: {
      status: string;
      errors: Array<{ code: string; nodeId: string; path: Array<string | number> }>;
    };
    expectedVariableNodes?: RuntimeIrType['nodes'];
    expectedInputs?: Record<string, { keys: string[]; type: 'number' | 'scalar' }>;
    expectedMinimumRuntimeVersion?: string;
  }>;
};

describe('Set Variable operation acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);
  it.each(variableParity.cases)('$name', (fixture) => {
    const graph = structuredClone(variableParity.editorGraph);
    graph.nodes = graph.nodes.map((node) => ({
      ...node,
      ...structuredClone(fixture.nodeOverrides?.[node.id] ?? {}),
    }));
    const definitions = structuredClone(BASIC_NODE_DEFINITIONS).map((definition) => ({
      ...definition,
      ...structuredClone(fixture.definitionOverrides?.[definition.type] ?? {}),
    }));
    const before = structuredClone({ graph, definitions });
    const result = compiler.compileWorkflow(graph, variableParity.inputSchema, definitions);
    expect({ graph, definitions }).toEqual(before);
    expect(result.success).toBe(fixture.valid);
    expect(result.validation.status).toBe(fixture.validation.status);
    expect(
      result.validation.errors.map(({ code, nodeId, path }) => ({ code, nodeId, path })),
    ).toEqual(fixture.validation.errors);
    if (!result.success) return;
    expect(result.runtimeIr.minimumRuntimeVersion).toBe(fixture.expectedMinimumRuntimeVersion);
    expect(result.runtimeIr.nodes.filter(({ type }) => type === 'flow.set_variable')).toEqual(
      fixture.expectedVariableNodes,
    );
    for (const [id, expected] of Object.entries(fixture.expectedInputs!)) {
      const config = SetVariableConfigContract.parse(
        graph.nodes.find((node) => node.id === id)!.config,
      );
      const inputs = setVariableInputs(config);
      expect(inputs.required).toEqual(expected.keys);
      expect(
        Object.values(inputs.properties).every(
          (field) => (field.type ?? 'scalar') === expected.type,
        ),
      ).toBe(true);
    }
    const validated = compiler.validateWorkflow(graph, variableParity.inputSchema, definitions);
    expect(validated.success).toBe(true);
    if (validated.success) expect(compiler.compileValidatedWorkflow(validated)).toEqual(result);
    const lowered = structuredClone(result.runtimeIr);
    lowered.minimumRuntimeVersion = '0.4.0';
    const hasOperation = graph.nodes.some((node) => Object.hasOwn(node.config, 'operation'));
    expect(RuntimeIr.safeParse(lowered).success).toBe(!hasOperation);
  });

  it('checks independent IR literals/keys and the portable resolved vector schema', () => {
    expect(
      compiler.compileWorkflow(
        variableParity.editorGraph,
        variableParity.inputSchema,
        BASIC_NODE_DEFINITIONS,
      ),
    ).toMatchObject({ success: true, runtimeIr: variableParity.runtimeIr });
    for (const change of [
      (node: RuntimeIrType['nodes'][number]) => {
        node.inputs.discount = { source: 'LITERAL', value: '5' };
      },
      (node: RuntimeIrType['nodes'][number]) => {
        node.inputs.extra = { source: 'LITERAL', value: 1 };
      },
      (node: RuntimeIrType['nodes'][number]) => {
        delete node.inputs.initial;
      },
      (node: RuntimeIrType['nodes'][number]) => {
        node.runtimeHandler = 'flow.delay';
      },
    ]) {
      const invalid = structuredClone(variableParity.runtimeIr);
      change(invalid.nodes.find(({ id }) => id === 'set')!);
      expect(RuntimeIr.safeParse(invalid).success).toBe(false);
    }
    for (const vector of variableParity.resolvedCases) {
      const config = SetVariableConfigContract.parse(vector.config);
      expect(Object.keys(vector.inputs).sort()).toEqual(setVariableInputs(config).required.sort());
      expect(
        Object.hasOwn(vector, 'expectedValue') !== Object.hasOwn(vector, 'expectedError'),
      ).toBe(true);
    }
  });

  it('uses the real draft compiler with one definition read and no operand lookups', async () => {
    const getProjectDraft = vi.fn().mockResolvedValue({
      version: 12,
      editorGraph: variableParity.editorGraph,
      inputSchema: variableParity.inputSchema,
    });
    const getActiveNodeDefinitions = vi.fn().mockResolvedValue(
      BASIC_NODE_DEFINITIONS.map(({ capabilities, ...definition }) => ({
        ...definition,
        NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
      })),
    );
    const result = await new WorkflowCompilerService({
      getProjectDraft,
      getActiveNodeDefinitions,
    } as unknown as WorkflowCompilerRepo).compileProjectDraft('variable-project');
    expect(result).toMatchObject({
      success: true,
      sourceDraftVersion: 12,
      runtimeIr: variableParity.runtimeIr,
    });
    expect(getProjectDraft).toHaveBeenCalledExactlyOnceWith('variable-project');
    expect(getActiveNodeDefinitions).toHaveBeenCalledExactlyOnceWith([
      'flow.start',
      'flow.delay',
      'flow.set_variable',
      'flow.end',
    ]);
  });
});

const loopParity = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'loop-parity.json'), 'utf8'),
) as {
  editorGraph: EditorGraphType;
  inputSchema: unknown;
  cases: Array<{
    name: string;
    omitNodes?: string[];
    nodeOverrides?: Record<string, Partial<EditorGraphType['nodes'][number]>>;
    extraNodes?: EditorGraphType['nodes'];
    edges?: EditorGraphType['edges'];
    validation: WorkflowValidationOutputType;
    minimumRuntimeVersion?: string;
  }>;
};

const postDelayParity = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'post-delay-parity.json'), 'utf8'),
) as {
  graphs: Record<string, EditorGraphType>;
  inputSchema: unknown;
  runtimeIr: Record<string, RuntimeIrType>;
  cases: Array<{
    name: string;
    graph: string;
    nodeId: string;
    postDelayMs?: unknown;
    definitionMinimumVersion?: string;
    expectedMinimumRuntimeVersion?: string;
    expectedPostDelayMs?: number | null;
    expectedDiagnostics?: Array<{ code: string; path: Array<string | number> }>;
  }>;
};

const elementQueryParity = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'element-query-parity.json'), 'utf8'),
) as {
  graphs: Record<string, EditorGraphType>;
  inputSchema: unknown;
  runtimeIr: Record<string, RuntimeIrType>;
  cases: Array<{
    name: string;
    graph: string;
    nodeOverrides?: Record<string, Partial<EditorGraphType['nodes'][number]>>;
    inputSchema?: unknown;
    definitionMinimumVersion?: string;
    expectedMinimumRuntimeVersion?: string;
    expectedNodeOverrides?: Record<string, Partial<RuntimeIrType['nodes'][number]>>;
    expectedDiagnostics?: Array<{ code: string; path: Array<string | number> }>;
  }>;
};

const publisherMessageParity = JSON.parse(
  fs.readFileSync(
    path.join(import.meta.dirname, 'fixtures', 'publisher-message-parity.json'),
    'utf8',
  ),
) as {
  graphs: Record<string, EditorGraphType>;
  inputSchema: unknown;
  runtimeIr: Record<string, RuntimeIrType>;
  cases: Array<{
    name: string;
    graph: string;
    nodeId: string;
    messages?: unknown;
    postDelayMs?: number;
    expectedPostDelayMs?: number;
    definitionMinimumVersion?: string;
    expectedMessages?: { success?: string; failure?: string };
    expectedMinimumRuntimeVersion?: string;
    expectedDiagnostics?: Array<{ code: string; path: Array<string | number> }>;
  }>;
};

describe('publisher-message compiler acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  it.each(publisherMessageParity.cases)('$name', (fixture) => {
    const graph = structuredClone(publisherMessageParity.graphs[fixture.graph]);
    const node = graph.nodes.find(({ id }) => id === fixture.nodeId)!;
    if (Object.hasOwn(fixture, 'messages')) Object.assign(node, { messages: fixture.messages });
    if (fixture.postDelayMs !== undefined) node.postDelayMs = fixture.postDelayMs;
    const definitions = structuredClone(BASIC_NODE_DEFINITIONS).map((definition) =>
      definition.type === 'flow.delay' && fixture.definitionMinimumVersion
        ? { ...definition, minimumRuntimeVersion: fixture.definitionMinimumVersion }
        : definition,
    );
    const before = structuredClone({ graph, definitions });
    const result = compiler.compileWorkflow(graph, publisherMessageParity.inputSchema, definitions);
    expect({ graph, definitions }).toEqual(before);
    if (fixture.expectedDiagnostics) {
      expect(result.success).toBe(false);
      expect(result.validation.errors.map(({ code, path }) => ({ code, path }))).toEqual(
        fixture.expectedDiagnostics,
      );
      expect(result).not.toHaveProperty('runtimeIr');
      expect(JSON.stringify(result)).not.toContain('Hidden');
      return;
    }
    expect(result.success).toBe(true);
    if (!result.success) return;
    const expected = structuredClone(publisherMessageParity.runtimeIr[fixture.graph]);
    expected.minimumRuntimeVersion = fixture.expectedMinimumRuntimeVersion!;
    const expectedNode = expected.nodes.find(({ id }) => id === fixture.nodeId)!;
    if (fixture.expectedMessages) expectedNode.messages = fixture.expectedMessages;
    if (fixture.expectedPostDelayMs !== undefined)
      expectedNode.postDelayMs = fixture.expectedPostDelayMs;
    expect(result.runtimeIr).toEqual(expected);
    const frozen = compiler.validateWorkflow(
      graph,
      publisherMessageParity.inputSchema,
      definitions,
    );
    expect(frozen.success).toBe(true);
    if (frozen.success) expect(compiler.compileValidatedWorkflow(frozen)).toEqual(result);
    expect({ graph, definitions }).toEqual(before);
  });

  it('preserves message policy through the live draft compiler without additional reads', async () => {
    const graph = structuredClone(publisherMessageParity.graphs.acyclic);
    graph.nodes[1].messages = { success: 'Done', failure: '' };
    const repository = {
      getProjectDraft: vi.fn().mockResolvedValue({
        editorGraph: graph,
        inputSchema: publisherMessageParity.inputSchema,
        version: 11,
      }),
      getActiveNodeDefinitions: vi.fn().mockResolvedValue(
        BASIC_NODE_DEFINITIONS.map(({ capabilities, ...definition }) => ({
          ...definition,
          NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
        })),
      ),
    };
    const result = await new WorkflowCompilerService(
      repository as unknown as WorkflowCompilerRepo,
    ).compileProjectDraft('project');
    expect(result.success).toBe(true);
    expect(result.sourceDraftVersion).toBe(11);
    if (result.success && result.runtimeIr) {
      expect(result.runtimeIr.nodes[1].messages).toEqual({ success: 'Done' });
    }
    expect(repository.getProjectDraft).toHaveBeenCalledTimes(1);
    expect(repository.getActiveNodeDefinitions).toHaveBeenCalledTimes(1);
    expect(graph.nodes[1].messages).toEqual({ success: 'Done', failure: '' });
  });

  it('keeps the aggregate IR size limit when individually valid messages expand escaped JSON', () => {
    const graph = structuredClone(publisherMessageParity.graphs.acyclic);
    graph.nodes = Array.from({ length: 500 }, (_, index): EditorGraphType['nodes'][number] => ({
      ...structuredClone(graph.nodes[1]),
      id: `n${index}`,
      type: index === 0 ? 'flow.start' : index === 499 ? 'flow.end' : 'flow.delay',
      bindings: index === 0 || index === 499 ? {} : { durationMs: { kind: 'LITERAL', value: 10 } },
      messages: { success: '\u0001'.repeat(1024), failure: '\u0002'.repeat(1024) },
    }));
    graph.entryNodeId = 'n0';
    graph.edges = graph.nodes.slice(1).map((node, index) => ({
      id: `e${index}`,
      sourceNodeId: `n${index}`,
      sourcePort: 'success',
      targetNodeId: node.id,
    }));
    const result = compiler.compileWorkflow(
      graph,
      publisherMessageParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(result.success).toBe(false);
    expect(result.validation.errors.map(({ code }) => code)).toEqual([
      'RUNTIME_IR_PAYLOAD_TOO_LARGE',
    ]);
    expect(result).not.toHaveProperty('runtimeIr');
  });
});

describe('element query compiler acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  it.each(elementQueryParity.cases)('$name', (fixture) => {
    const graph = structuredClone(elementQueryParity.graphs[fixture.graph]);
    for (const node of graph.nodes) Object.assign(node, fixture.nodeOverrides?.[node.id]);
    const inputSchema = structuredClone(fixture.inputSchema ?? elementQueryParity.inputSchema);
    const definitions = structuredClone(BASIC_NODE_DEFINITIONS).map((definition) =>
      definition.type === 'android.read_text' && fixture.definitionMinimumVersion
        ? { ...definition, minimumRuntimeVersion: fixture.definitionMinimumVersion }
        : definition,
    );
    const before = structuredClone({ graph, inputSchema, definitions });
    const result = compiler.compileWorkflow(graph, inputSchema, definitions);
    expect({ graph, inputSchema, definitions }).toEqual(before);
    if (fixture.expectedDiagnostics) {
      expect(result.success).toBe(false);
      expect(result.validation.errors.map(({ code, path }) => ({ code, path }))).toEqual(
        fixture.expectedDiagnostics,
      );
      expect(result).not.toHaveProperty('runtimeIr');
      return;
    }
    expect(result.success).toBe(true);
    if (!result.success) return;
    const expected = structuredClone(elementQueryParity.runtimeIr[fixture.graph]);
    expected.inputSchema = inputSchema as RuntimeIrType['inputSchema'];
    expected.minimumRuntimeVersion = fixture.expectedMinimumRuntimeVersion ?? '0.3.0';
    for (const node of expected.nodes)
      Object.assign(node, fixture.expectedNodeOverrides?.[node.id]);
    expect(result.runtimeIr).toEqual(expected);

    // Submission scanning validates its frozen definition manifest before the same compiler entry.
    const frozen = compiler.validateWorkflow(
      graph,
      inputSchema,
      JSON.parse(JSON.stringify(definitions)),
    );
    expect(frozen.success).toBe(true);
    if (frozen.success) expect(compiler.compileValidatedWorkflow(frozen)).toEqual(result);
    expect({ graph, inputSchema, definitions }).toEqual(before);
  });

  it('compiles the stored draft with one catalog read and preserves the source version', async () => {
    const repository = {
      getProjectDraft: vi.fn().mockResolvedValue({
        editorGraph: elementQueryParity.graphs.check,
        inputSchema: elementQueryParity.inputSchema,
        version: 7,
      }),
      getActiveNodeDefinitions: vi.fn().mockResolvedValue(
        BASIC_NODE_DEFINITIONS.map(({ capabilities, ...definition }) => ({
          ...definition,
          NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
        })),
      ),
    };
    const result = await new WorkflowCompilerService(
      repository as unknown as WorkflowCompilerRepo,
    ).compileProjectDraft('query-project');
    expect(result.success).toBe(true);
    expect(result.sourceDraftVersion).toBe(7);
    if (result.success) expect(result.runtimeIr).toEqual(elementQueryParity.runtimeIr.check);
    expect(repository.getProjectDraft).toHaveBeenCalledTimes(1);
    expect(repository.getActiveNodeDefinitions).toHaveBeenCalledTimes(1);
  });
});

describe('post-delay compiler acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  it.each(postDelayParity.cases)('$name', (fixture) => {
    const graph = structuredClone(postDelayParity.graphs[fixture.graph]);
    const before = structuredClone(graph);
    const node = graph.nodes.find(({ id }) => id === fixture.nodeId)!;
    if (Object.hasOwn(fixture, 'postDelayMs')) {
      Object.assign(node, { postDelayMs: fixture.postDelayMs });
    }
    const source = structuredClone(graph);
    const definitions = BASIC_NODE_DEFINITIONS.map((definition) =>
      definition.type === 'flow.delay' && fixture.definitionMinimumVersion
        ? { ...definition, minimumRuntimeVersion: fixture.definitionMinimumVersion }
        : definition,
    );
    const result = compiler.compileWorkflow(graph, postDelayParity.inputSchema, definitions);
    expect(graph).toEqual(source);
    if (fixture.expectedDiagnostics) {
      expect(result.success).toBe(false);
      expect(result.validation.errors.map(({ code, path }) => ({ code, path }))).toEqual(
        fixture.expectedDiagnostics,
      );
      expect(result).not.toHaveProperty('runtimeIr');
      return;
    }
    expect(result.success).toBe(true);
    if (!result.success) return;
    const expected = structuredClone(postDelayParity.runtimeIr[fixture.graph]);
    expected.minimumRuntimeVersion = fixture.expectedMinimumRuntimeVersion!;
    if (fixture.expectedPostDelayMs != null) {
      expected.nodes.find(({ id }) => id === fixture.nodeId)!.postDelayMs =
        fixture.expectedPostDelayMs;
    }
    expect(result.runtimeIr).toEqual(expected);
    if (fixture.postDelayMs === 0) {
      const absent = compiler.compileWorkflow(before, postDelayParity.inputSchema, definitions);
      expect(absent.success && absent.runtimeIr).toEqual(result.runtimeIr);
    }
  });

  it('preserves positive policy through the existing draft API service without per-node reads', async () => {
    const graph = structuredClone(postDelayParity.graphs.acyclic);
    graph.nodes[1].postDelayMs = 1000;
    const repository = {
      getProjectDraft: vi.fn().mockResolvedValue({
        editorGraph: graph,
        inputSchema: postDelayParity.inputSchema,
        version: 9,
      }),
      getActiveNodeDefinitions: vi.fn().mockResolvedValue(
        BASIC_NODE_DEFINITIONS.map(({ capabilities, ...definition }) => ({
          ...definition,
          NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
        })),
      ),
    };
    const result = await new WorkflowCompilerService(
      repository as unknown as WorkflowCompilerRepo,
    ).compileProjectDraft('project');
    expect(result.success).toBe(true);
    expect(result.sourceDraftVersion).toBe(9);
    if (result.success) {
      expect(result.runtimeIr.minimumRuntimeVersion).toBe('0.3.0');
      expect(result.runtimeIr.nodes[1].postDelayMs).toBe(1000);
    }
    expect(repository.getProjectDraft).toHaveBeenCalledTimes(1);
    expect(repository.getActiveNodeDefinitions).toHaveBeenCalledTimes(1);
  });
});

describe('controlled-loop acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  it.each(loopParity.cases)('$name', (fixture) => {
    const graph = EditorGraph.parse({
      ...loopParity.editorGraph,
      nodes: loopParity.editorGraph.nodes
        .filter(({ id }) => !fixture.omitNodes?.includes(id))
        .map((node) => ({ ...node, ...fixture.nodeOverrides?.[node.id] }))
        .concat(fixture.extraNodes ?? []),
      edges: fixture.edges ?? loopParity.editorGraph.edges,
    });
    const result = compiler.compileWorkflow(graph, loopParity.inputSchema, BASIC_NODE_DEFINITIONS);
    expect(result.validation).toEqual(fixture.validation);
    expect(result.success).toBe(fixture.validation.status === 'VALID');
    if (result.success) {
      expect(result.runtimeIr.minimumRuntimeVersion).toBe(fixture.minimumRuntimeVersion);
      expect(result.runtimeIr.formatVersion).toBe(1);
      expect(result.runtimeIr.edges).toEqual(graph.edges);
      expect(result.runtimeIr.nodes.map(({ id }) => id)).toEqual(graph.nodes.map(({ id }) => id));
      expect(result.runtimeIr.nodes.every((node) => !Object.hasOwn(node, 'editor'))).toBe(true);
    } else {
      expect(result).not.toHaveProperty('runtimeIr');
    }
  });

  it('preserves higher trusted definition minimums with numeric version ordering', () => {
    for (const version of ['0.3.0', '0.10.0']) {
      const definitions = BASIC_NODE_DEFINITIONS.map((definition) =>
        definition.type === 'flow.delay'
          ? { ...definition, minimumRuntimeVersion: version }
          : definition,
      );
      const result = compiler.compileWorkflow(
        loopParity.editorGraph,
        loopParity.inputSchema,
        definitions,
      );
      expect(result.success).toBe(true);
      if (result.success) expect(result.runtimeIr.minimumRuntimeVersion).toBe(version);
    }
  });

  it('applies the same loop floor through live draft compilation', async () => {
    const repository = {
      getProjectDraft: vi.fn().mockResolvedValue({
        editorGraph: loopParity.editorGraph,
        inputSchema: loopParity.inputSchema,
        version: 7,
      }),
      getActiveNodeDefinitions: vi.fn().mockResolvedValue(
        BASIC_NODE_DEFINITIONS.map(({ capabilities, ...definition }) => ({
          ...definition,
          NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
        })),
      ),
    };
    const result = await new WorkflowCompilerService(
      repository as unknown as WorkflowCompilerRepo,
    ).compileProjectDraft('project');
    expect(result.success).toBe(true);
    expect(result.sourceDraftVersion).toBe(7);
    if (result.success) expect(result.runtimeIr.minimumRuntimeVersion).toBe('0.2.0');
    expect(repository.getActiveNodeDefinitions).toHaveBeenCalledTimes(1);
  });
});

const targetingCases = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'targeting-parity.json'), 'utf8'),
) as Array<{
  name: string;
  type: string;
  config: EditorGraphType['nodes'][number]['config'];
  bindings: EditorGraphType['nodes'][number]['bindings'];
  paths: string[][];
}>;

const bindingCases = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'binding-parity.json'), 'utf8'),
) as Array<{
  name: string;
  graph: unknown;
  paths: Array<{ node: number; field: string; section?: 'bindings' | 'config' | 'ports' }>;
}>;

describe('binding parity', () => {
  it.each(bindingCases)('$name', ({ graph: raw, paths }) => {
    const graph = EditorGraph.parse(raw);
    const errors = [
      ...validateEditorGraphTopology(graph),
      ...validateEditorGraphCatalog(graph, BASIC_NODE_DEFINITIONS),
    ];
    const deferredIndex = graph.nodes.findIndex(({ type }) => type === 'flow.wait_variable');
    if (deferredIndex >= 0) {
      expect(errors).toEqual([
        {
          code: 'NODE_TYPE_NOT_ACTIVE',
          message: WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES.NODE_TYPE_NOT_ACTIVE,
          nodeId: graph.nodes[deferredIndex].id,
          path: ['nodes', deferredIndex, 'type'],
        },
      ]);
      return;
    }
    expect(buildValidationOutput({ errors })).toEqual({
      status: paths.length ? 'INVALID' : 'VALID',
      errors: paths.map(({ node, field, section = 'bindings' }) => {
        const code =
          section === 'ports'
            ? 'SWITCH_PORT_EDGE_COUNT_INVALID'
            : section === 'config'
              ? 'NODE_CONFIG_INVALID'
              : 'NODE_VALUE_BINDING_INVALID';
        return {
          code,
          message: WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES[code],
          nodeId: graph.nodes[node].id,
          path: ['nodes', node, section, field],
        };
      }),
      warnings: [],
      truncated: false,
    });
  });
});

describe('targeting parity', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  it.each(targetingCases)('$name', ({ type, config, bindings, paths }) => {
    const graph = EditorGraph.parse({
      schemaVersion: 1,
      entryNodeId: 'start',
      nodes: [
        {
          id: 'start',
          type: 'flow.start',
          config: {},
          bindings: {},
          errorPolicy: 'STOP',
          editor: { x: 0, y: 0 },
        },
        { id: 'target', type, config, bindings, errorPolicy: 'STOP', editor: { x: 0, y: 0 } },
        {
          id: 'end',
          type: 'flow.end',
          config: {},
          bindings: {},
          errorPolicy: 'STOP',
          editor: { x: 0, y: 0 },
        },
      ],
      edges: [
        { id: 'e1', sourceNodeId: 'start', sourcePort: 'success', targetNodeId: 'target' },
        { id: 'e2', sourceNodeId: 'target', sourcePort: 'success', targetNodeId: 'end' },
      ],
    });
    const target = ANDROID_NODE_DEFINITIONS.find((entry) => entry.type === type);
    if (!target) throw new Error(`Unknown fixture node type ${type}`);
    const errors = [
      ...validateEditorGraphTopology(graph),
      ...validateEditorGraphCatalog(graph, [
        definition('flow.start', ['success']),
        target,
        definition('flow.end', []),
      ]),
    ];
    expect(buildValidationOutput({ errors })).toEqual({
      status: paths.length ? 'INVALID' : 'VALID',
      errors: paths.map((segments) => {
        const code =
          segments[0] === 'config'
            ? 'NODE_CONFIG_INVALID'
            : segments.length === 2 &&
                (bindings as Record<string, { kind?: string }>)[segments[1]]?.kind === 'NODE_OUTPUT'
              ? 'NODE_VALUE_BINDING_INVALID'
              : 'NODE_BINDINGS_INVALID';
        return {
          code,
          message: WORKFLOW_VALIDATION_DIAGNOSTIC_MESSAGES[code],
          nodeId: 'target',
          path: ['nodes', 1, ...segments],
        };
      }),
      warnings: [],
      truncated: false,
    });

    if (type === 'android.screenshot') {
      const compiled = compiler.compileWorkflow(graph, EMPTY_SCHEMA, BASIC_NODE_DEFINITIONS);
      expect(compiled.validation).toEqual(buildValidationOutput({ errors }));
      expect(compiled.success).toBe(paths.length === 0);
      if (compiled.success) {
        expect(compiled.runtimeIr.nodes.find(({ id }) => id === 'target')).toMatchObject({
          config,
          inputs: Object.fromEntries(
            Object.entries(bindings).map(([field, binding]) => [
              field,
              Object.fromEntries(
                Object.entries(binding as Record<string, unknown>).map(([key, value]) => [
                  key === 'kind' ? 'source' : key,
                  value,
                ]),
              ),
            ]),
          ),
        });
      }
    }
  });

  it('preserves a frozen full-screen Screenshot definition', () => {
    const source = bindingCases.find(({ name }) => name === 'direct output');
    const graph = EditorGraph.parse(source?.graph);
    const capture = graph.nodes.find(({ type }) => type === 'android.screenshot');
    if (!capture) throw new Error('Missing Screenshot test node');
    capture.config = {};

    const definitions = BASIC_NODE_DEFINITIONS.map((definition) =>
      definition.type === 'android.screenshot'
        ? { ...definition, configSchema: EMPTY_SCHEMA, editorHints: {} }
        : definition,
    );
    const compiled = compiler.compileWorkflow(graph, EMPTY_SCHEMA, definitions);
    expect(compiled.success).toBe(true);
    if (compiled.success) {
      expect(compiled.runtimeIr.nodes.find(({ id }) => id === capture.id)).toMatchObject({
        config: {},
        inputs: {},
      });
    }
  });
});

function fixture(name: string): EditorGraphType {
  const value: unknown = JSON.parse(
    fs.readFileSync(path.join(import.meta.dirname, 'fixtures', name), 'utf8'),
  );
  return EditorGraph.parse((value as { editorGraph: unknown }).editorGraph);
}

function codes(graph: EditorGraphType): string[] {
  return validateEditorGraphTopology(graph).map(({ code }) => code);
}

const EMPTY_SCHEMA = {
  type: 'object' as const,
  properties: {},
  required: [],
  additionalProperties: false as const,
};

describe('Key Event authoring and compilation', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  function graph(config: EditorGraphType['nodes'][number]['config'], type = 'android.key_event') {
    return EditorGraph.parse({
      schemaVersion: 1,
      entryNodeId: 'start',
      nodes: [
        {
          id: 'start',
          type: 'flow.start',
          config: {},
          bindings: {},
          errorPolicy: 'STOP',
          editor: { x: 0, y: 0 },
        },
        { id: 'key', type, config, bindings: {}, errorPolicy: 'STOP', editor: { x: 200, y: 0 } },
        {
          id: 'end',
          type: 'flow.end',
          config: {},
          bindings: {},
          errorPolicy: 'STOP',
          editor: { x: 400, y: 0 },
        },
      ],
      edges: [
        { id: 'e1', sourceNodeId: 'start', sourcePort: 'success', targetNodeId: 'key' },
        { id: 'e2', sourceNodeId: 'key', sourcePort: 'success', targetNodeId: 'end' },
      ],
    });
  }

  it.each(Object.values(AndroidKeyCode))('compiles %s without coercion or bindings', (keyCode) => {
    const result = compiler.compileWorkflow(
      graph({ keyCode }),
      EMPTY_SCHEMA,
      BASIC_NODE_DEFINITIONS,
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.runtimeIr.minimumRuntimeVersion).toBe('0.1.1');
    expect(result.runtimeIr.nodes.find(({ id }) => id === 'key')).toEqual({
      id: 'key',
      type: 'android.key_event',
      runtimeHandler: 'android.key_event',
      config: { keyCode },
      inputs: {},
      timeoutMs: 30_000,
      retryPolicy: { maxAttempts: 1, delayMs: 0 },
      errorPolicy: 'STOP',
    });
  });

  it.each<{
    name: string;
    config: EditorGraphType['nodes'][number]['config'];
    field?: string;
  }>([
    { name: 'missing', config: {} },
    { name: 'null', config: { keyCode: null } },
    { name: 'number', config: { keyCode: 66 } },
    { name: 'numeric string', config: { keyCode: '66' } },
    { name: 'empty', config: { keyCode: '' } },
    { name: 'whitespace', config: { keyCode: ' ' } },
    { name: 'lowercase', config: { keyCode: 'keycode_enter' } },
    { name: 'alias', config: { keyCode: 'ENTER' } },
    { name: 'padded key', config: { keyCode: ' KEYCODE_ENTER ' } },
    { name: 'IME action', config: { keyCode: 'IME_ACTION_SEARCH' } },
    { name: 'unlisted Android key', config: { keyCode: 'KEYCODE_POWER' } },
    { name: 'extra config', config: { keyCode: 'KEYCODE_ENTER', repeat: 2 }, field: 'repeat' },
  ])('rejects $name through ordinary field validation', ({ config, field }) => {
    const source = graph(config);
    const errors = validateEditorGraphCatalog(source, BASIC_NODE_DEFINITIONS);
    expect(errors).toEqual([
      expect.objectContaining({
        code: 'NODE_CONFIG_INVALID',
        nodeId: 'key',
        path: ['nodes', 1, 'config', field ?? 'keyCode'],
      }),
    ]);
    const result = compiler.compileWorkflow(source, EMPTY_SCHEMA, BASIC_NODE_DEFINITIONS);
    expect(result.success).toBe(false);
    expect(result.validation.errors).toEqual(errors);
  });

  it('rejects bindings instead of treating keyCode as a dynamic input', () => {
    const source = graph({ keyCode: AndroidKeyCode.ENTER });
    source.nodes[1].bindings.keyCode = { kind: 'LITERAL', value: AndroidKeyCode.SEARCH };
    expect(validateEditorGraphCatalog(source, BASIC_NODE_DEFINITIONS)).toEqual([
      expect.objectContaining({
        code: 'NODE_VALUE_BINDING_INVALID',
        path: ['nodes', 1, 'bindings', 'keyCode'],
      }),
    ]);
    expect(compiler.compileWorkflow(source, EMPTY_SCHEMA, BASIC_NODE_DEFINITIONS).success).toBe(
      false,
    );
  });

  it('publishes no data fields for a later node to read', () => {
    const source = graph({ keyCode: AndroidKeyCode.ENTER });
    source.nodes.splice(2, 0, {
      id: 'input',
      type: 'android.input_text',
      config: {},
      bindings: { text: { kind: 'NODE_OUTPUT', nodeId: 'key', field: 'keyCode' } },
      errorPolicy: 'STOP',
      editor: { x: 300, y: 0 },
    });
    source.edges[1].targetNodeId = 'input';
    source.edges.push({
      id: 'e3',
      sourceNodeId: 'input',
      sourcePort: 'success',
      targetNodeId: 'end',
    });
    expect(validateEditorGraphCatalog(source, BASIC_NODE_DEFINITIONS)).toEqual([
      expect.objectContaining({
        code: 'NODE_VALUE_BINDING_INVALID',
        path: ['nodes', 2, 'bindings', 'text'],
      }),
    ]);
  });

  it('retains explicit timeout, retry and error routing, and rejects unknown ports', () => {
    const source = graph({ keyCode: AndroidKeyCode.SEARCH });
    Object.assign(source.nodes[1], {
      timeoutMs: 1500,
      retryPolicy: { maxAttempts: 2, delayMs: 25 },
      errorPolicy: 'ERROR_BRANCH',
    });
    source.edges.push({
      id: 'error',
      sourceNodeId: 'key',
      sourcePort: 'error',
      targetNodeId: 'end',
    });
    const result = compiler.compileWorkflow(source, EMPTY_SCHEMA, BASIC_NODE_DEFINITIONS);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.runtimeIr.nodes.find(({ id }) => id === 'key')).toMatchObject({
        timeoutMs: 1500,
        retryPolicy: { maxAttempts: 2, delayMs: 25 },
        errorPolicy: 'ERROR_BRANCH',
      });
    }
    source.edges[2].sourcePort = 'search';
    const invalid = compiler.compileWorkflow(source, EMPTY_SCHEMA, BASIC_NODE_DEFINITIONS);
    expect(invalid.success).toBe(false);
    expect(invalid.validation.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'EDGE_SOURCE_PORT_NOT_FOUND',
          path: ['edges', 2, 'sourcePort'],
        }),
      ]),
    );
  });

  it.each(['android.press_back', 'android.press_home'])('keeps %s unchanged', (type) => {
    const result = compiler.compileWorkflow(graph({}, type), EMPTY_SCHEMA, BASIC_NODE_DEFINITIONS);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.runtimeIr.minimumRuntimeVersion).toBe('0.1.0');
      expect(result.runtimeIr.nodes.find(({ id }) => id === 'key')).toMatchObject({
        type,
        runtimeHandler: type,
        config: {},
        inputs: {},
        timeoutMs: 30_000,
      });
    }
  });
});

function definition(
  type: string,
  ports: WorkflowNodeDefinitionType['outputPorts']['ports'],
  configSchema: WorkflowNodeDefinitionType['configSchema'] = EMPTY_SCHEMA,
): WorkflowNodeDefinitionType {
  return {
    type,
    configSchema,
    outputPorts: { ports },
    editorHints: { bindingKinds: Object.values(WorkflowBindingKind) },
  };
}

describe('validateEditorGraph', () => {
  it('accepts a minimal Start to End graph', () => {
    expect(
      buildValidationOutput({ errors: validateEditorGraphTopology(fixture('valid-minimal.json')) }),
    ).toEqual({
      status: 'VALID',
      errors: [],
      warnings: [],
      truncated: false,
    });
  });

  it('reports unsupported schema versions without rejecting the transport shape', () => {
    const graph = fixture('valid-minimal.json');
    graph.schemaVersion = 2;

    expect(codes(graph)).toContain('GRAPH_SCHEMA_VERSION_UNSUPPORTED');
  });

  it('reports duplicate node and edge IDs in deterministic order', () => {
    const graph = fixture('valid-minimal.json');
    graph.nodes.push({ ...graph.nodes[1] });
    graph.edges.push({ ...graph.edges[0] });

    const first = buildValidationOutput({ errors: validateEditorGraphTopology(graph) });
    const second = buildValidationOutput({ errors: validateEditorGraphTopology(graph) });

    expect(first).toEqual(second);
    expect(first.errors.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['EDGE_ID_DUPLICATED', 'NODE_ID_DUPLICATED']),
    );
  });

  it('requires exactly one Start node and a matching entry node', () => {
    const noStart = fixture('valid-minimal.json');
    noStart.nodes[0].type = 'flow.delay';

    expect(codes(noStart)).toEqual(
      expect.arrayContaining([
        'START_NODE_COUNT_INVALID',
        'ENTRY_NODE_INVALID',
        'END_NODE_UNREACHABLE',
      ]),
    );

    const wrongEntry = fixture('valid-minimal.json');
    wrongEntry.entryNodeId = 'end_01';
    expect(codes(wrongEntry)).toContain('ENTRY_NODE_INVALID');

    const multipleStarts = fixture('valid-minimal.json');
    multipleStarts.nodes.push({
      ...multipleStarts.nodes[0],
      id: 'start_02',
    });
    expect(codes(multipleStarts)).toEqual(
      expect.arrayContaining(['START_NODE_COUNT_INVALID', 'ENTRY_NODE_INVALID']),
    );
  });

  it('reports missing edge endpoints without crashing traversal', () => {
    const graph = fixture('valid-minimal.json');
    graph.edges.push({
      id: 'missing_source',
      sourceNodeId: 'unknown_source',
      sourcePort: 'success',
      targetNodeId: 'end_01',
    });
    graph.edges.push({
      id: 'missing_target',
      sourceNodeId: 'start_01',
      sourcePort: 'success',
      targetNodeId: 'unknown_target',
    });

    expect(codes(graph)).toEqual(
      expect.arrayContaining(['EDGE_SOURCE_NODE_NOT_FOUND', 'EDGE_TARGET_NODE_NOT_FOUND']),
    );
  });

  it('rejects outgoing edges from End nodes', () => {
    const graph = fixture('valid-minimal.json');
    graph.edges.push({
      id: 'edge_from_end',
      sourceNodeId: 'end_01',
      sourcePort: 'success',
      targetNodeId: 'start_01',
    });

    expect(codes(graph)).toContain('END_NODE_HAS_OUTGOING_EDGE');
  });

  it('reports unreachable nodes and the absence of a reachable End', () => {
    const graph = fixture('valid-minimal.json');
    graph.edges = [];

    expect(codes(graph)).toEqual(
      expect.arrayContaining(['NODE_UNREACHABLE', 'END_NODE_UNREACHABLE']),
    );
  });

  it('rejects self-cycles and multi-node cycles', () => {
    expect(codes(fixture('invalid-cycle.json'))).toContain('GRAPH_CYCLE_DETECTED');

    const graph = fixture('valid-minimal.json');
    graph.nodes.splice(1, 0, {
      id: 'delay_01',
      type: 'flow.delay',
      config: {},
      bindings: {},
      errorPolicy: 'STOP',
      editor: { x: 220, y: 180 },
    });
    graph.edges = [
      {
        id: 'edge_01',
        sourceNodeId: 'start_01',
        sourcePort: 'success',
        targetNodeId: 'delay_01',
      },
      {
        id: 'edge_02',
        sourceNodeId: 'delay_01',
        sourcePort: 'success',
        targetNodeId: 'start_01',
      },
      {
        id: 'edge_03',
        sourceNodeId: 'delay_01',
        sourcePort: 'success',
        targetNodeId: 'end_01',
      },
    ];

    expect(codes(graph)).toContain('GRAPH_CYCLE_DETECTED');
  });

  it('fails graph limits before topology validation', () => {
    const nodeLimited = fixture('valid-minimal.json');
    nodeLimited.nodes = Array.from({ length: EDITOR_GRAPH_MAX_NODES + 1 }, (_, index) => ({
      ...nodeLimited.nodes[0],
      id: `node_${index}`,
    }));
    expect(codes(nodeLimited)).toEqual(['GRAPH_NODE_LIMIT_EXCEEDED']);

    const edgeLimited = fixture('valid-minimal.json');
    edgeLimited.edges = Array.from({ length: EDITOR_GRAPH_MAX_EDGES + 1 }, (_, index) => ({
      ...edgeLimited.edges[0],
      id: `edge_${index}`,
    }));
    expect(codes(edgeLimited)).toEqual(['GRAPH_EDGE_LIMIT_EXCEEDED']);
  });

  it('caps diagnostics and marks the response as truncated', () => {
    const graph = fixture('valid-minimal.json');
    graph.nodes.push(
      ...Array.from({ length: EDITOR_GRAPH_MAX_DIAGNOSTICS + 1 }, (_, index) => ({
        id: `unreachable_${index}`,
        type: 'flow.delay',
        config: {},
        bindings: {},
        errorPolicy: 'STOP' as const,
        editor: { x: index, y: 0 },
      })),
    );

    const result = buildValidationOutput({ errors: validateEditorGraphTopology(graph) });

    expect(result.errors).toHaveLength(EDITOR_GRAPH_MAX_DIAGNOSTICS);
    expect(result.truncated).toBe(true);
    expect(result.errors.every(({ code }) => code === 'NODE_UNREACHABLE')).toBe(true);
  });

  it('validates active node types and source ports against the supplied catalog', () => {
    const graph = fixture('valid-minimal.json');
    graph.edges[0].sourcePort = 'unknown';

    const diagnostics = validateEditorGraphCatalog(graph, [definition('flow.start', ['success'])]);

    expect(diagnostics.map(({ code }) => code)).toEqual(
      expect.arrayContaining(['EDGE_SOURCE_PORT_NOT_FOUND', 'NODE_TYPE_NOT_ACTIVE']),
    );
  });

  it.each([
    [{}, 'requiredValue'],
    [{ requiredValue: 1.5 }, 'requiredValue'],
    [{ requiredValue: 11 }, 'requiredValue'],
    [{ requiredValue: 5, name: 'wrong' }, 'name'],
    [{ requiredValue: 5, name: 'ABC', enabled: 'yes' }, 'enabled'],
    [{ requiredValue: 5, name: 'ABC', extra: true }, 'extra'],
    [{ requiredValue: 5, '': true }, ''],
  ])('reports invalid config at the field path', (config, invalidField) => {
    const graph = fixture('valid-minimal.json');
    graph.nodes.splice(1, 0, {
      id: 'configured_01',
      type: 'test.config',
      config,
      bindings: {},
      errorPolicy: 'STOP',
      editor: { x: 1, y: 1 },
    });
    const configSchema: WorkflowNodeDefinitionType['configSchema'] = {
      type: 'object',
      properties: {
        requiredValue: { type: 'integer', minimum: 1, maximum: 10 },
        name: { type: 'string', minLength: 2, maxLength: 4, pattern: '^[A-Z]+$' },
        enabled: { type: 'boolean' },
      },
      required: ['requiredValue'],
      additionalProperties: false,
    };

    const diagnostics = validateEditorGraphCatalog(graph, [
      definition('flow.start', ['success']),
      definition('flow.end', []),
      definition('test.config', ['success'], configSchema),
    ]);

    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'NODE_CONFIG_INVALID',
        nodeId: 'configured_01',
        path: ['nodes', 1, 'config', invalidField],
      }),
    );
  });

  it('rejects a binding kind not published by the node definition', () => {
    const graph = fixture('valid-minimal.json');
    graph.nodes.splice(1, 0, {
      id: 'constrained_01',
      type: 'test.constrained',
      config: {},
      bindings: {
        value: { kind: WorkflowBindingKind.FLOW_VARIABLE, name: 'sharedValue' },
      },
      errorPolicy: 'STOP',
      editor: { x: 1, y: 1 },
    });
    graph.edges = [
      {
        id: 'edge_01',
        sourceNodeId: 'start_01',
        sourcePort: 'success',
        targetNodeId: 'constrained_01',
      },
      {
        id: 'edge_02',
        sourceNodeId: 'constrained_01',
        sourcePort: 'success',
        targetNodeId: 'end_01',
      },
    ];
    const constrainedDefinition: WorkflowNodeDefinitionType = {
      ...definition('test.constrained', ['success']),
      inputSchema: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
        additionalProperties: false,
      },
      editorHints: { bindingKinds: [WorkflowBindingKind.LITERAL] },
    };

    const diagnostics = validateEditorGraphCatalog(graph, [
      definition('flow.start', ['success']),
      constrainedDefinition,
      definition('flow.end', []),
    ]);

    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'NODE_VALUE_BINDING_INVALID',
        nodeId: 'constrained_01',
        path: ['nodes', 1, 'bindings', 'value'],
      }),
    );
  });
});

const findItemParity = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'find-item-parity.json'), 'utf8'),
) as {
  inputSchema: unknown;
  graphs: Record<string, EditorGraphType>;
  runtimeIr: Record<string, RuntimeIrType>;
  cases: Array<{
    id: string;
    graph: string;
    patches?: Array<{ path: Array<string | number>; value?: unknown; remove?: boolean }>;
    expectedDiagnostics?: Array<{ code: string; path: Array<string | number> }>;
  }>;
};

function patchFindExample(
  value: object,
  edits: NonNullable<(typeof findItemParity)['cases'][number]['patches']>,
) {
  for (const edit of edits) {
    let parent = value as Record<string | number, unknown>;
    for (const key of edit.path.slice(0, -1)) parent = parent[key] as typeof parent;
    const key = edit.path.at(-1)!;
    if (edit.remove) delete parent[key];
    else parent[key] = structuredClone(edit.value);
  }
}

describe('Find Item compiler and binding acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);
  it.each(findItemParity.cases)('$id', (fixture) => {
    const graph = structuredClone(findItemParity.graphs[fixture.graph]);
    patchFindExample(graph, fixture.patches ?? []);
    const result = compiler.compileWorkflow(
      graph,
      findItemParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    if (fixture.expectedDiagnostics) {
      expect(result.success).toBe(false);
      expect(result.validation.errors.map(({ code, path }) => ({ code, path }))).toEqual(
        fixture.expectedDiagnostics,
      );
      return;
    }
    expect(result.success).toBe(true);
    if (!result.success) return;
    const expected = structuredClone(findItemParity.runtimeIr[fixture.graph]);
    const changes = (fixture.patches ?? []).map((edit) => ({
      ...edit,
      path: edit.path.map((key) => (key === 'bindings' ? 'inputs' : key)),
      value:
        typeof edit.value === 'object' && edit.value !== null && 'kind' in edit.value
          ? Object.fromEntries(
              Object.entries(edit.value).map(([key, value]) => [
                key === 'kind' ? 'source' : key,
                value,
              ]),
            )
          : edit.value,
    }));
    patchFindExample(expected, changes);
    expect(result.runtimeIr).toEqual(expected);
  });

  it('preserves valid Unicode without a Find-specific string quota', () => {
    const graph = structuredClone(findItemParity.graphs.base);
    for (const [value, valid] of [
      ['ế'.repeat(1365) + 'a', true],
      ['ế'.repeat(5000), true],
      ['\ud800', false],
    ] as const) {
      graph.nodes[1].bindings.keyword = { kind: 'LITERAL', value };
      const result = compiler.compileWorkflow(
        graph,
        findItemParity.inputSchema,
        BASIC_NODE_DEFINITIONS,
      );
      expect(result.success).toBe(valid);
      if (result.success)
        expect(result.runtimeIr.nodes[1].inputs.keyword).toEqual({ source: 'LITERAL', value });
      else
        expect(result.validation.errors.map(({ code }) => code)).toEqual([
          'NODE_VALUE_BINDING_INVALID',
        ]);
    }
  });

  it('uses normal static string types, required workflow inputs and producer checks for both inputs', () => {
    for (const field of ['containerResourceId', 'keyword']) {
      for (const binding of [
        { kind: 'LITERAL', value: '  Tên sản phẩm 🎟️  ' },
        { kind: 'WORKFLOW_INPUT', inputName: 'productTitle' },
        { kind: 'FLOW_VARIABLE', name: 'selection' },
        { kind: 'GLOBAL_VARIABLE', name: 'selection' },
        { kind: 'NODE_OUTPUT', nodeId: 'producer', field: 'text' },
      ]) {
        const graph = structuredClone(findItemParity.graphs.producer);
        graph.nodes[2].bindings[field] = binding;
        const result = compiler.compileWorkflow(
          graph,
          findItemParity.inputSchema,
          BASIC_NODE_DEFINITIONS,
        );
        expect(result.success).toBe(true);
        if (result.success)
          expect(result.runtimeIr.nodes[2].inputs[field]).toEqual(
            Object.fromEntries(
              Object.entries(binding).map(([key, value]) => [
                key === 'kind' ? 'source' : key,
                value,
              ]),
            ),
          );
      }
    }
    const optional = { ...(findItemParity.inputSchema as object), required: [] };
    expect(
      compiler.compileWorkflow(findItemParity.graphs.base, optional, BASIC_NODE_DEFINITIONS)
        .success,
    ).toBe(false);
    const wrongSchema = {
      type: 'object',
      properties: { productTitle: { type: 'boolean' } },
      required: ['productTitle'],
      additionalProperties: false,
    };
    expect(
      compiler.compileWorkflow(findItemParity.graphs.base, wrongSchema, BASIC_NODE_DEFINITIONS)
        .success,
    ).toBe(false);
    const wrongOutput = structuredClone(findItemParity.graphs.producer);
    wrongOutput.nodes[1].type = 'android.check_element';
    wrongOutput.nodes[2].bindings.keyword = {
      kind: 'NODE_OUTPUT',
      nodeId: 'producer',
      field: 'exists',
    };
    expect(
      compiler.compileWorkflow(wrongOutput, findItemParity.inputSchema, BASIC_NODE_DEFINITIONS)
        .success,
    ).toBe(false);
  });

  it('rejects a later producer and accepts Find coordinates for targeting', () => {
    const graph = structuredClone(findItemParity.graphs.producer);
    graph.nodes[1].bindings = { selector_id: { kind: 'LITERAL', value: 'com.example:id/title' } };
    graph.nodes[2].bindings.keyword = { kind: 'NODE_OUTPUT', nodeId: 'producer', field: 'text' };
    graph.edges = [
      { id: 'a', sourceNodeId: 'start', sourcePort: 'success', targetNodeId: 'find' },
      { id: 'b', sourceNodeId: 'find', sourcePort: 'success', targetNodeId: 'producer' },
      { id: 'c', sourceNodeId: 'producer', sourcePort: 'success', targetNodeId: 'end' },
    ];
    const later = compiler.compileWorkflow(
      graph,
      findItemParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(later.success).toBe(false);
    expect(later.validation.errors.map(({ code }) => code)).toEqual(['NODE_VALUE_BINDING_INVALID']);
    const dynamic = structuredClone(findItemParity.graphs.base);
    dynamic.nodes.splice(2, 0, {
      id: 'tap',
      type: 'android.tap',
      config: { targetMode: 'ABSOLUTE_PIXELS' },
      bindings: {
        x: { kind: 'NODE_OUTPUT', nodeId: 'find', field: 'x' },
        y: { kind: 'NODE_OUTPUT', nodeId: 'find', field: 'y' },
      },
      errorPolicy: 'STOP',
      editor: {},
    });
    dynamic.edges[1].targetNodeId = 'tap';
    dynamic.edges.push({
      id: 'e3',
      sourceNodeId: 'tap',
      sourcePort: 'success',
      targetNodeId: 'end',
    });
    const result = compiler.compileWorkflow(
      dynamic,
      findItemParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.runtimeIr.minimumRuntimeVersion).toBe('0.4.0');
  });

  it('preserves simple Find config and common settings through frozen compilation and hashing', () => {
    const graph = structuredClone(findItemParity.graphs.base);
    Object.assign(graph.nodes[1], {
      postDelayMs: 25,
      messages: { success: 'Đã tìm thấy' },
      retryPolicy: { maxAttempts: 1, delayMs: 10 },
    });
    const definitions = structuredClone(BASIC_NODE_DEFINITIONS);
    const findDefinition = definitions.find(({ type }) => type === 'android.find_item')!;
    findDefinition.defaultTimeoutMs = 60000;
    findDefinition.inputSchema.properties.containerResourceId.description =
      'Choose the list container';
    const snapshot = prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: graph,
        inputSchema: findItemParity.inputSchema as Prisma.JsonObject,
        validationSummary: {},
        contentHash: 'a'.repeat(64),
      },
      definitions: definitions.map(({ capabilities, ...definition }) => ({
        ...definition,
        contentHash: sha256Hex(definition),
        NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
      })),
    });
    const frozen = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
    const entries = frozen.nodeDefinitionManifest.definitions as Prisma.JsonObject[];
    const compilerDefinitions = entries.map(
      ({ capabilityCodes, contentHash: _hash, ...definition }) => ({
        ...definition,
        capabilities: capabilityCodes,
      }),
    );
    const current = compiler.compileWorkflow(graph, findItemParity.inputSchema, definitions);
    const result = compiler.compileWorkflow(
      frozen.editorGraph,
      frozen.inputSchema,
      compilerDefinitions,
    );
    expect(current.success).toBe(true);
    expect(result.success).toBe(true);
    if (!current.success || !result.success) return;
    expect(result.runtimeIr).toEqual(current.runtimeIr);
    const hash = finalizeWorkflowRevisionContentHash({
      source: frozen,
      runtimeIr: result.runtimeIr,
    });
    definitions.find(({ type }) => type === 'android.find_item')!.description =
      'Changed mutable catalog';
    expect(
      finalizeWorkflowRevisionContentHash({ source: frozen, runtimeIr: result.runtimeIr }),
    ).toBe(hash);
    expect(
      compiler.compileWorkflow(frozen.editorGraph, frozen.inputSchema, compilerDefinitions),
    ).toEqual(result);
    expect(result.runtimeIr.nodes[1]).toMatchObject({
      timeoutMs: 60000,
      postDelayMs: 25,
      messages: { success: 'Đã tìm thấy' },
      retryPolicy: { maxAttempts: 1, delayMs: 10 },
    });
  });
});

describe('T26 dynamic targeting parity', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);
  const vectors = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, 'fixtures', 'dynamic-targeting-parity.json'),
      'utf8',
    ),
  ) as Array<{
    name: string;
    editorGraph: EditorGraphType;
    inputSchema: unknown;
    expectedDiagnostics: Array<{ code: string; path: (string | number)[] }>;
    runtimeIr?: RuntimeIrType;
  }>;

  it.each(vectors)('$name', ({ editorGraph, inputSchema, expectedDiagnostics, runtimeIr }) => {
    const result = compiler.compileWorkflow(editorGraph, inputSchema, BASIC_NODE_DEFINITIONS);
    expect(result.validation.errors.map(({ code, path }) => ({ code, path }))).toEqual(
      expectedDiagnostics,
    );
    expect(result.success).toBe(expectedDiagnostics.length === 0);
    if (result.success) expect(result.runtimeIr).toEqual(runtimeIr);
  });

  it('preserves dynamic targeting through frozen revisions without lowering a higher definition floor', () => {
    const vector = vectors.find(({ name }) => name === 'android.tap/ABSOLUTE_PIXELS/NODE_OUTPUT')!;
    const source = prepareWorkflowRevisionSourceSnapshot({
      draft: {
        version: 1,
        editorGraph: vector.editorGraph,
        inputSchema: vector.inputSchema as Prisma.JsonObject,
        validationSummary: {},
        contentHash: 'a'.repeat(64),
      },
      definitions: BASIC_NODE_DEFINITIONS.map(({ capabilities, ...definition }) => ({
        ...definition,
        contentHash: sha256Hex(definition),
        NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
      })),
    });
    const frozen = JSON.parse(JSON.stringify(source)) as typeof source;
    const definitions = (frozen.nodeDefinitionManifest.definitions as Prisma.JsonObject[]).map(
      ({ capabilityCodes, contentHash: _hash, ...definition }) => ({
        ...definition,
        capabilities: capabilityCodes,
      }),
    );
    const result = compiler.compileWorkflow(frozen.editorGraph, frozen.inputSchema, definitions);
    expect(result.success).toBe(true);
    if (result.success) expect(result.runtimeIr).toEqual(vector.runtimeIr);
    const higher = BASIC_NODE_DEFINITIONS.map((definition) =>
      definition.type === 'android.tap'
        ? { ...definition, minimumRuntimeVersion: '1.0.0' }
        : definition,
    );
    const upgraded = compiler.compileWorkflow(vector.editorGraph, vector.inputSchema, higher);
    expect(upgraded.success).toBe(true);
    if (upgraded.success) expect(upgraded.runtimeIr.minimumRuntimeVersion).toBe('1.0.0');
  });
});

const callApiParity = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'call-api-parity.json'), 'utf8'),
);
function callApiGraph(item: (typeof callApiParity)['cases'][number]): EditorGraphType {
  const graph = structuredClone(callApiParity.editorGraph);
  patchFindExample(graph, item.patches);
  return graph;
}
describe('T33 Call API binding/compiler acceptance', () => {
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);
  it('binds mapped response values into Set Variable and Switch', () => {
    const vector = callApiParity.cases.find((item) => item.id === 'response-fields-token-chain');
    const variable = callApiGraph(vector);
    variable.nodes[3] = {
      id: 'main',
      type: 'flow.set_variable',
      config: { scope: 'FLOW', name: 'accessToken' },
      bindings: { value: { kind: 'NODE_OUTPUT', nodeId: 'request', field: 'accessToken' } },
      errorPolicy: 'STOP',
      editor: {},
    };
    expect(
      compiler.compileWorkflow(variable, callApiParity.inputSchema, BASIC_NODE_DEFINITIONS).success,
    ).toBe(true);
    const branch = callApiGraph(vector);
    const rule = 'bfbb31bc-d4b5-44ec-b9eb-a09d68e74083';
    branch.nodes[3] = {
      id: 'main',
      type: 'flow.switch',
      config: { rules: [{ id: rule, operator: 'IS_NOT_EMPTY' }] },
      bindings: { value: { kind: 'NODE_OUTPUT', nodeId: 'request', field: 'productName' } },
      errorPolicy: 'STOP',
      editor: {},
    };
    branch.edges[3].sourcePort = 'default';
    branch.edges.push({ id: 'e5', sourceNodeId: 'main', sourcePort: rule, targetNodeId: 'end' });
    expect(
      compiler.compileWorkflow(branch, callApiParity.inputSchema, BASIC_NODE_DEFINITIONS).success,
    ).toBe(true);
  });
  it.each(callApiParity.cases)('$id', (item) => {
    const graph = callApiGraph(item);
    const result = compiler.compileWorkflow(
      graph,
      callApiParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    if (item.expectedDiagnostics) {
      expect(result.success).toBe(false);
      expect(result.validation.errors.map(({ code, path }) => ({ code, path }))).toEqual(
        item.expectedDiagnostics,
      );
      expect(JSON.stringify(result.validation)).not.toContain('Authorization: secret');
      return;
    }
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(sha256Hex(result.runtimeIr)).toBe(item.expected.canonicalRuntimeIrHash);
    expect(result.runtimeIr.minimumRuntimeVersion).toBe(item.expected.minimumRuntimeVersion);
    expect(result.runtimeIr.requiredCapabilities).toEqual(item.expected.requiredCapabilities);
    expect(result.runtimeIr.networkRequirements ?? null).toEqual(item.expected.networkRequirements);
    const node = result.runtimeIr.nodes.find((n) => n.id === 'request');
    if (!node) return;
    expect(node.inputs).toEqual(item.expected.inputs);
    expect(node.config).toEqual(graph.nodes.find((n) => n.id === 'request')!.config);
    expect(node).toMatchObject({ retryPolicy: { maxAttempts: 1, delayMs: 0 }, timeoutMs: 30000 });
    expect(node).not.toHaveProperty('editor');
  });
  it('requires successful producer paths and compatible workflow input types while preserving 0/false', () => {
    const graph = callApiGraph(
      callApiParity.cases.find((c) => c.id === 'multipart-header-api-key'),
    );
    graph.edges.push({
      id: 'bypass',
      sourceNodeId: 'start',
      sourcePort: 'success',
      targetNodeId: 'request',
    });
    expect(
      compiler.compileWorkflow(graph, callApiParity.inputSchema, BASIC_NODE_DEFINITIONS).success,
    ).toBe(false);
    const clean = callApiGraph(callApiParity.cases[0]);
    clean.nodes[2].bindings.requestPath = { kind: 'WORKFLOW_INPUT', inputName: 'quantity' };
    expect(
      compiler.compileWorkflow(clean, callApiParity.inputSchema, BASIC_NODE_DEFINITIONS).success,
    ).toBe(false);
    clean.nodes[2].bindings.requestPath = { kind: 'LITERAL', value: '/v1/a %' };
    clean.nodes[2].bindings.score = { kind: 'LITERAL', value: 0 };
    const result = compiler.compileWorkflow(
      clean,
      callApiParity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(result.success).toBe(true);
    if (result.success)
      expect(result.runtimeIr.nodes[2].inputs.score).toEqual({ source: 'LITERAL', value: 0 });
  });
  it('rejects tampered requirements and unsafe literal byte budgets without performing fetch', () => {
    const probes = [
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No outbound request permitted')),
      vi.spyOn(dns, 'lookup').mockImplementation(() => {
        throw new Error('No DNS permitted');
      }),
      vi.spyOn(childProcess, 'spawn').mockImplementation(() => {
        throw new Error('No process dispatch permitted');
      }),
      vi
        .spyOn(fs.promises, 'open')
        .mockRejectedValue(new Error('No artifact file access permitted')),
    ];
    try {
      const result = compiler.compileWorkflow(
        callApiGraph(callApiParity.cases[0]),
        callApiParity.inputSchema,
        BASIC_NODE_DEFINITIONS,
      );
      expect(result.success).toBe(true);
      if (!result.success) return;
      const tampered = structuredClone(result.runtimeIr);
      tampered.networkRequirements!.destinations[0].origin = 'https://other.example.com';
      expect(RuntimeIr.safeParse(tampered).success).toBe(false);
      delete tampered.networkRequirements;
      expect(RuntimeIr.safeParse(tampered).success).toBe(false);
      for (const item of callApiParity.requirementsTamperCases) {
        const ir = structuredClone(result.runtimeIr);
        if (item.remove) delete ir.networkRequirements;
        else ir.networkRequirements = item.value;
        expect(RuntimeIr.safeParse(ir).success).toBe(false);
      }
      const invalidKey = callApiGraph(callApiParity.cases[0]);
      Object.defineProperty(invalidKey.nodes[2].bindings, '__proto__', {
        value: { kind: 'LITERAL', value: 'unused' },
        enumerable: true,
      });
      const invalidResult = compiler.compileWorkflow(
        invalidKey,
        callApiParity.inputSchema,
        BASIC_NODE_DEFINITIONS,
      );
      expect(invalidResult.validation.errors).toContainEqual(
        expect.objectContaining({
          code: 'NODE_VALUE_BINDING_INVALID',
          nodeId: 'request',
          path: ['nodes', 2, 'bindings', '__proto__'],
        }),
      );
      const graph = callApiGraph(callApiParity.cases[0]);
      graph.nodes[2].bindings.requestPath = { kind: 'LITERAL', value: '/' + 'ế'.repeat(3000) };
      expect(
        compiler.compileWorkflow(graph, callApiParity.inputSchema, BASIC_NODE_DEFINITIONS).success,
      ).toBe(false);
      for (const probe of probes) expect(probe).not.toHaveBeenCalled();
    } finally {
      for (const probe of probes) probe.mockRestore();
    }
  });
});

describe('Save Report authoring and compiler parity', () => {
  const parity = JSON.parse(
    fs.readFileSync(new URL('./fixtures/save-report-parity.json', import.meta.url), 'utf8'),
  ) as {
    definition: unknown;
    editorGraph: EditorGraphType;
    inputSchema: unknown;
    runtimeIr: RuntimeIrType;
    cases: Array<{
      name: string;
      valid: boolean;
      nodeOverrides?: Record<string, Partial<EditorGraphType['nodes'][number]>>;
      extraReport?: EditorGraphType['nodes'][number];
      inputSchema?: unknown;
      validation: {
        status: string;
        errors: Array<{ code: string; nodeId?: string; path: Array<string | number> }>;
      };
      expectedReportNodes?: RuntimeIrType['nodes'];
      expectedMinimumRuntimeVersion?: string;
    }>;
  };
  const compiler = new WorkflowCompilerService({} as WorkflowCompilerRepo);

  it.each(parity.cases)('$name', (testCase) => {
    const graph = structuredClone(parity.editorGraph);
    graph.nodes = graph.nodes.map((node) => ({ ...node, ...testCase.nodeOverrides?.[node.id] }));
    if (testCase.extraReport) {
      graph.nodes.splice(-1, 0, testCase.extraReport);
      graph.edges[2].targetNodeId = testCase.extraReport.id;
      graph.edges.push({
        id: 'e4',
        sourceNodeId: testCase.extraReport.id,
        sourcePort: 'success',
        targetNodeId: 'end',
      });
    }
    const before = structuredClone(graph);
    const result = compiler.compileWorkflow(
      graph,
      testCase.inputSchema ?? parity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(result.success).toBe(testCase.valid);
    expect(result.validation.status).toBe(testCase.validation.status);
    expect(
      result.validation.errors.map(({ code, nodeId, path }) => ({ code, nodeId, path })),
    ).toEqual(testCase.validation.errors);
    expect(graph).toEqual(before);
    expect(JSON.stringify(result.validation)).not.toContain('private');
    if (result.success) {
      expect(result.runtimeIr.nodes.filter(({ type }) => type === 'flow.save_report')).toEqual(
        testCase.expectedReportNodes,
      );
      expect(result.runtimeIr.minimumRuntimeVersion).toBe(testCase.expectedMinimumRuntimeVersion);
      expect(result.runtimeIr.requiredCapabilities).toEqual([]);
      expect(result.runtimeIr).not.toHaveProperty('reportSchema');
      expect(result.runtimeIr).not.toHaveProperty('networkRequirements');
    }
  });

  it('keeps producer success-path checks, old workflow versions and immutable catalog inputs', () => {
    expect(parity.definition).toEqual(
      BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'flow.save_report'),
    );
    const baseline = compiler.compileWorkflow(
      parity.editorGraph,
      parity.inputSchema,
      BASIC_NODE_DEFINITIONS,
    );
    expect(baseline.success && baseline.runtimeIr).toEqual(parity.runtimeIr);
    const graph = structuredClone(parity.editorGraph);
    graph.nodes[1].errorPolicy = 'ERROR_BRANCH';
    graph.edges.push({
      id: 'error',
      sourceNodeId: 'delay',
      sourcePort: 'error',
      targetNodeId: 'report',
    });
    const failed = compiler.compileWorkflow(graph, parity.inputSchema, BASIC_NODE_DEFINITIONS);
    expect(failed.validation.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'NODE_VALUE_BINDING_INVALID',
          path: ['nodes', 2, 'bindings', 'value4'],
        }),
      ]),
    );
    graph.nodes = graph.nodes.filter(({ id }) => id !== 'report');
    graph.nodes[1].errorPolicy = 'STOP';
    graph.edges = [
      { id: 'e1', sourceNodeId: 'start', sourcePort: 'success', targetNodeId: 'delay' },
      { id: 'e2', sourceNodeId: 'delay', sourcePort: 'success', targetNodeId: 'end' },
    ];
    const old = compiler.compileWorkflow(graph, parity.inputSchema, BASIC_NODE_DEFINITIONS);
    expect(old.success && old.runtimeIr.minimumRuntimeVersion).toBe('0.1.0');
    expect(
      BASIC_NODE_DEFINITIONS.find(({ type }) => type === 'flow.save_report')!.inputSchema
        .properties,
    ).toEqual({});
  });

  it('binds configured API response outputs without changing network requirements', () => {
    const graph = structuredClone(parity.editorGraph);
    const login: EditorGraphType['nodes'][number] = {
      id: 'login',
      type: 'network.http.request',
      config: {
        method: 'POST',
        origin: 'https://api.example.com',
        query: [],
        headers: [],
        authorization: { type: 'NONE' },
        body: { type: 'NONE' },
        responseMode: 'REQUIRE_2XX',
        responseFields: [{ name: 'staticId', pointer: '/id', type: 'string', required: true }],
      },
      bindings: { requestPath: { kind: 'LITERAL', value: '/upload' } },
      errorPolicy: 'STOP',
      editor: { x: 0, y: 0 },
    };
    graph.nodes.splice(2, 0, login);
    graph.nodes[3].bindings.value1 = { kind: 'NODE_OUTPUT', nodeId: 'login', field: 'staticId' };
    graph.edges[1].targetNodeId = 'login';
    graph.edges.push({
      id: 'e4',
      sourceNodeId: 'login',
      sourcePort: 'success',
      targetNodeId: 'report',
    });
    const result = compiler.compileWorkflow(graph, parity.inputSchema, BASIC_NODE_DEFINITIONS);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.runtimeIr.requiredCapabilities).toEqual(['network.http.request']);
    expect(result.runtimeIr.networkRequirements).toEqual({
      schemaVersion: 1,
      destinations: [{ origin: 'https://api.example.com', uploadsArtifacts: false }],
    });
  });
});
