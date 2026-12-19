import { BASIC_NODE_DEFINITIONS } from '../definitions/basic-node-definitions.ts';
import { NodeCatalogRepo } from '../node-catalog.repo.ts';
import { GetNodeCatalogOutput } from '../node-catalog.model.ts';
import { NodeCatalogService } from '../node-catalog.service.ts';

vi.mock('../node-catalog.repo.ts', () => ({
  NodeCatalogRepo: class NodeCatalogRepo {},
}));

function storedDefinition(type: string, minimumRuntimeVersion: string) {
  const definition = BASIC_NODE_DEFINITIONS.find((item) => item.type === type)!;
  const { capabilities, ...fields } = definition;

  return {
    ...fields,
    minimumRuntimeVersion,
    NodeDefinitionCapability: capabilities.map((code) => ({
      Capability: {
        code,
        name: code,
        description: code,
        isSensitive: true,
      },
    })),
  };
}

describe('NodeCatalogService', () => {
  it('filters query nodes until 0.3.0 and preserves the older filtered catalog hash', async () => {
    const definitions = BASIC_NODE_DEFINITIONS.map((node) =>
      storedDefinition(node.type, node.minimumRuntimeVersion),
    );
    const getActiveCatalog = vi.fn().mockResolvedValue(definitions);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);
    const older = await service.getCatalog({ runtimeVersion: '0.2.0' });
    const supported = await service.getCatalog({ runtimeVersion: '0.3.0' });
    const queryTypes = ['android.read_text', 'android.check_element'];
    expect(older.nodes.some(({ type }) => queryTypes.includes(type))).toBe(false);
    expect(supported.nodes.filter(({ type }) => queryTypes.includes(type))).toHaveLength(2);
    expect(GetNodeCatalogOutput.safeParse(supported).success).toBe(true);
    expect(supported.catalogHash).not.toBe(older.catalogHash);
    expect((await service.getCatalog({ runtimeVersion: '0.3.0' })).catalogHash).toBe(
      supported.catalogHash,
    );
    getActiveCatalog.mockResolvedValue(
      definitions.filter(({ type }) => !queryTypes.includes(type)),
    );
    expect((await service.getCatalog({ runtimeVersion: '0.2.0' })).catalogHash).toBe(
      older.catalogHash,
    );
  });
  it('adds Key Event only for supporting runtimes and preserves the old catalog hash', async () => {
    const definitions = BASIC_NODE_DEFINITIONS.map((node) =>
      storedDefinition(node.type, node.minimumRuntimeVersion),
    );
    const getActiveCatalog = vi.fn().mockResolvedValue(definitions);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);
    const old = await service.getCatalog({ runtimeVersion: '0.1.0' });
    const supported = await service.getCatalog({ runtimeVersion: '0.1.1' });

    expect(old.nodes).toHaveLength(12);
    expect(old.nodes.some(({ type }) => type === 'android.key_event')).toBe(false);
    expect(supported.nodes).toHaveLength(13);
    expect(
      supported.nodes.find(({ type }) => type === 'android.key_event')?.configSchema.required,
    ).toEqual(['keyCode']);
    for (const result of [old, supported]) {
      expect(result.nodes.map(({ type }) => type)).toEqual(
        expect.arrayContaining(['android.press_back', 'android.press_home']),
      );
      expect(GetNodeCatalogOutput.safeParse(result).success).toBe(true);
    }
    expect(supported.catalogHash).not.toBe(old.catalogHash);
    expect((await service.getCatalog({ runtimeVersion: '0.1.1' })).catalogHash).toBe(
      supported.catalogHash,
    );
    getActiveCatalog.mockResolvedValue(
      definitions.filter(({ type }) => type !== 'android.key_event'),
    );
    expect((await service.getCatalog({ runtimeVersion: '0.1.0' })).catalogHash).toBe(
      old.catalogHash,
    );
  });

  it('returns only definitions supported by the requested Runtime version', async () => {
    const getActiveCatalog = vi
      .fn()
      .mockResolvedValue([
        storedDefinition('android.tap', '0.1.0'),
        storedDefinition('android.screenshot', '0.2.0'),
      ]);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);

    const result = await service.getCatalog({ runtimeVersion: '0.1.0' });

    expect(result.nodes.map(({ type }) => type)).toEqual(['android.tap']);
    expect(GetNodeCatalogOutput.safeParse(result).success).toBe(true);
  });

  it('returns a stable hash for unchanged catalog content', async () => {
    const getActiveCatalog = vi.fn().mockResolvedValue([storedDefinition('android.tap', '0.1.0')]);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);

    const first = await service.getCatalog({ runtimeVersion: '0.1.0' });
    const second = await service.getCatalog({ runtimeVersion: '0.1.0' });

    expect(first.catalogHash).toBe(second.catalogHash);
  });
});

describe('Find Item catalog compatibility', () => {
  it('excludes it from 0.3.0 without changing the filtered hash', async () => {
    const definitions = BASIC_NODE_DEFINITIONS.map((node) =>
      storedDefinition(node.type, node.minimumRuntimeVersion),
    );
    const getActiveCatalog = vi.fn().mockResolvedValue(definitions);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);
    const old = await service.getCatalog({ runtimeVersion: '0.3.0' });
    const next = await service.getCatalog({ runtimeVersion: '0.4.0' });
    expect(old.nodes.some(({ type }) => type === 'android.find_item')).toBe(false);
    expect(next.nodes.find(({ type }) => type === 'android.find_item')).toMatchObject({
      name: 'Find Item',
      runtimeHandler: 'android.find_item',
    });
    expect(GetNodeCatalogOutput.safeParse(next).success).toBe(true);
    expect(next.catalogHash).not.toBe(old.catalogHash);
    getActiveCatalog.mockResolvedValue(
      definitions.filter(({ type }) => type !== 'android.find_item'),
    );
    expect((await service.getCatalog({ runtimeVersion: '0.3.0' })).catalogHash).toBe(
      old.catalogHash,
    );
  });
});

describe('Save Report catalog compatibility', () => {
  it('filters by 0.4.0 and serializes typed metadata without changing older hashes', async () => {
    const definitions = BASIC_NODE_DEFINITIONS.map((node) =>
      storedDefinition(node.type, node.minimumRuntimeVersion),
    );
    const getActiveCatalog = vi.fn().mockResolvedValue(definitions);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);
    const older = await service.getCatalog({ runtimeVersion: '0.3.0' });
    const current = await service.getCatalog({ runtimeVersion: '0.4.0' });
    expect(older.nodes.some(({ type }) => type === 'flow.save_report')).toBe(false);
    expect(
      JSON.parse(JSON.stringify(current)).nodes.find(
        (n: { type: string }) => n.type === 'flow.save_report',
      ),
    ).toMatchObject({
      capabilities: [],
      inputSchema: {
        dynamicInputs: {
          reportValue: {
            bindingKeyFrom: 'config.fields[].inputKey',
            valueTypeFrom: 'config.fields[].type',
          },
        },
      },
    });
    getActiveCatalog.mockResolvedValue(
      definitions.filter(({ type }) => type !== 'flow.save_report'),
    );
    expect((await service.getCatalog({ runtimeVersion: '0.3.0' })).catalogHash).toBe(
      older.catalogHash,
    );
    expect((await service.getCatalog({ runtimeVersion: '0.4.0' })).catalogHash).not.toBe(
      current.catalogHash,
    );
  });
});

describe('Set Variable operation catalog compatibility', () => {
  it('publishes operation metadata from 0.5.0 without changing the older filtered hash', async () => {
    const definitions = BASIC_NODE_DEFINITIONS.map((node) =>
      storedDefinition(node.type, node.minimumRuntimeVersion),
    );
    const getActiveCatalog = vi.fn().mockResolvedValue(definitions);
    const service = new NodeCatalogService({ getActiveCatalog } as unknown as NodeCatalogRepo);
    const old = await service.getCatalog({ runtimeVersion: '0.4.0' });
    const current = await service.getCatalog({ runtimeVersion: '0.5.0' });
    expect(old.nodes.some(({ type }) => type === 'flow.set_variable')).toBe(false);
    expect(current.nodes.find(({ type }) => type === 'flow.set_variable')).toMatchObject({
      minimumRuntimeVersion: '0.5.0',
      inputSchema: {
        required: [],
        dynamicInputs: {
          variableOperand: {
            bindingKeysFrom: [
              'config.initialInputKey',
              'config.steps[].inputKey',
              'config.parts[].inputKey',
            ],
          },
        },
      },
    });
    expect(current.catalogHash).not.toBe(old.catalogHash);
    getActiveCatalog.mockResolvedValue(
      definitions.filter(({ type }) => type !== 'flow.set_variable'),
    );
    expect((await service.getCatalog({ runtimeVersion: '0.4.0' })).catalogHash).toBe(
      old.catalogHash,
    );
  });
});
