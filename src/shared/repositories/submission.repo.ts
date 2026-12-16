import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../services/prisma.service.ts';
import type { ReleaseChannelValue } from '../constants/release-channel.constant.ts';
import { JsonValue } from '@prisma/client/runtime/client';

export type FindSubmissionOutput = {
  id: string;
  productId: string;
  status: string;
  // Which channel the release this build produces belongs to. Copied from the Submission
  // rather than passed in: a parameter is somewhere the wrong value can be supplied.
  type: ReleaseChannelValue;
  contentHash: string;
  scanStatus: string;
  productSnapshot: {
    // Null on a private-only Product, which never fills marketplace metadata.
    slug: string | null;
  };
  releaseRequest: {
    minimumLauncherVersion: string;
    minimumRuntimeVersion: string;
    version: string;
  };
  runtimeIr: {
    entryNodeId: string;
    requiredCapabilities: string[];
    [key: string]: unknown;
  };
  inputSchema: JsonValue;
  capabilityManifest: JsonValue;
};

@Injectable()
export class SubmissionRepository {
  constructor(@Inject(PrismaService) private readonly prismaService: PrismaService) {}

  private get prisma() {
    return this.prismaService.getClient();
  }

  async findById(id: string): Promise<FindSubmissionOutput | null> {
    const submission = await this.prisma.submission.findUnique({
      where: { id },
      include: {
        WorkflowRevision: true,
      },
    });

    if (!submission) return null;

    return {
      ...submission,
      type: submission.type,
      productSnapshot: submission.productSnapshot as {
        slug: string | null;
      },
      contentHash: submission.WorkflowRevision.contentHash as string,
      releaseRequest: submission.releaseRequest as {
        minimumLauncherVersion: string;
        minimumRuntimeVersion: string;
        version: string;
      },
      runtimeIr: submission.WorkflowRevision.runtimeIr as {
        entryNodeId: string;
        requiredCapabilities: string[];
        [key: string]: unknown;
      },
      inputSchema: submission.WorkflowRevision.inputSchema as JsonValue,
      capabilityManifest: submission.WorkflowRevision.capabilityManifest as JsonValue,
    };
  }
}
