import { readFileSync } from 'node:fs';
import { NodeDefinitionStatus } from '../../../generated/prisma/enums.ts';
import type { Prisma } from '../../../generated/prisma/client.ts';
import { PrismaService } from '../../../shared/services/prisma.service.ts';
import { NodeCatalogRepo } from '../node-catalog.repo.ts';
import { BASIC_NODE_DEFINITIONS } from '../definitions/basic-node-definitions.ts';
import { WorkflowCompilerRepo } from '../../workflow-compiler/workflow-compiler.repo.ts';
import { WorkflowCompilerService } from '../../workflow-compiler/workflow-compiler.service.ts';
import type { EditorGraphType } from '../../workflow-validation/workflow-validation.model.ts';

vi.mock('../../../shared/services/prisma.service.ts', () => ({
  PrismaService: class PrismaService {},
}));

describe('NodeCatalogRepo', () => {
  it('loads only active, non-deleted definitions and capability links', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prismaService = {
      getClient: () => ({ nodeDefinition: { findMany } }),
    } as unknown as PrismaService;
    const repository = new NodeCatalogRepo(prismaService);

    await repository.getActiveCatalog();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: NodeDefinitionStatus.ACTIVE,
          deletedAt: null,
        },
      }),
    );
    expect(findMany.mock.calls[0][0].select.NodeDefinitionCapability.where).toEqual({
      deletedAt: null,
      Capability: { deletedAt: null },
    });
  });
});

it('compiles a stored Save Report draft through the real service and repository', async () => {
  const fixture = JSON.parse(
    readFileSync(
      new URL('../../workflow-validation/test/fixtures/save-report-parity.json', import.meta.url),
      'utf8',
    ),
  ) as { editorGraph: EditorGraphType; inputSchema: Prisma.JsonObject; runtimeIr: unknown };
  const types = [...new Set(fixture.editorGraph.nodes.map(({ type }) => type))];
  const storedDefinitions = BASIC_NODE_DEFINITIONS.filter(({ type }) => types.includes(type)).map(
    ({ capabilities, ...definition }) => ({
      ...definition,
      NodeDefinitionCapability: capabilities.map((code) => ({ Capability: { code } })),
    }),
  );
  const draft = {
    version: 7,
    editorGraph: fixture.editorGraph as unknown as Prisma.JsonObject,
    inputSchema: fixture.inputSchema,
  } satisfies NonNullable<Awaited<ReturnType<WorkflowCompilerRepo['getProjectDraft']>>>;
  const findFirst = vi.fn().mockResolvedValue(draft);
  const findMany = vi.fn().mockResolvedValue(storedDefinitions);
  const prismaService = {
    getClient: () => ({ projectDraft: { findFirst }, nodeDefinition: { findMany } }),
  } as unknown as PrismaService;
  const repository = new WorkflowCompilerRepo(prismaService);
  const projectId = '11111111-1111-4111-8111-111111111111';

  const result = await new WorkflowCompilerService(repository).compileProjectDraft(projectId);

  expect(result).toMatchObject({
    success: true,
    sourceDraftVersion: 7,
    runtimeIr: fixture.runtimeIr,
  });
  expect(findFirst).toHaveBeenCalledExactlyOnceWith({
    where: { projectId, deletedAt: null, Project: { is: { deletedAt: null } } },
    select: { version: true, editorGraph: true, inputSchema: true },
  });
  expect(findMany).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      where: { type: { in: types }, status: NodeDefinitionStatus.ACTIVE, deletedAt: null },
      select: expect.objectContaining({
        type: true,
        name: true,
        description: true,
        category: true,
        runtimeHandler: true,
        minimumRuntimeVersion: true,
        defaultTimeoutMs: true,
        configSchema: true,
        inputSchema: true,
        outputSchema: true,
        outputPorts: true,
        editorHints: true,
        NodeDefinitionCapability: expect.objectContaining({
          select: { Capability: { select: { code: true } } },
        }),
      }),
    }),
  );
});
