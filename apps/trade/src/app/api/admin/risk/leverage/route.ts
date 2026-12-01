import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminError, requireAdmin } from "@/server/admin";
import { appendAuditEvent } from "@/server/ledger";
import { withSerializableRetry } from "@/server/db";
import {
  leverageMaximumForCategory,
  validateLeveragePolicyConfiguration,
} from "@/server/leverage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UpdateLeveragePolicy = z.object({
  enabled: z.boolean(),
  configuration: z.record(z.unknown()),
});

export async function PUT(request: Request) {
  try {
    const actorId = await requireAdmin("RISK_MANAGE");
    const body = UpdateLeveragePolicy.safeParse(await request.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: "Invalid class leverage policy." }, { status: 400 });

    const validationError = validateLeveragePolicyConfiguration(body.data.configuration);
    if (validationError) return NextResponse.json({ error: validationError }, { status: 400 });

    const configuration = JSON.parse(JSON.stringify(body.data.configuration)) as Prisma.InputJsonValue;
    const rule = await withSerializableRetry(async (tx) => {
      const current = await tx.riskRule.findUnique({ where: { code: "LEVERAGE_POLICY" } });
      const pendingRequests = await tx.adminChangeRequest.findMany({
        where: {
          domain: "RISK",
          action: "UPDATE_RISK_RULE",
          entityId: "LEVERAGE_POLICY",
          status: "PENDING",
        },
        select: { id: true },
      });

      const instruments = await tx.instrument.findMany({
        where: { OR: [{ leverageDefault: { not: null } }, { leverageMax: { not: null } }] },
        select: { symbol: true, category: true, leverageDefault: true, leverageMax: true },
      });
      for (const instrument of instruments) {
        const classMaximum = leverageMaximumForCategory(configuration, instrument.category);
        if (
          classMaximum &&
          (instrument.leverageDefault?.gt(classMaximum) || instrument.leverageMax?.gt(classMaximum))
        ) {
          throw new AdminError(
            `${instrument.symbol} has an asset leverage override above the proposed ${classMaximum.toString()}x class maximum.`,
            400,
          );
        }
      }

      const cancelledAt = new Date();
      let cancelledPendingRequests = 0;
      if (pendingRequests.length > 0) {
        const cancelled = await tx.adminChangeRequest.updateMany({
          where: { id: { in: pendingRequests.map((item) => item.id) }, status: "PENDING" },
          data: {
            status: "CANCELLED",
            reviewedById: actorId,
            reviewedAt: cancelledAt,
            cancelledAt,
            reviewNote: "Superseded by a direct class leverage policy save.",
          },
        });
        cancelledPendingRequests = cancelled.count;
      }

      const saved = await tx.riskRule.upsert({
        where: { code: "LEVERAGE_POLICY" },
        update: {
          enabled: body.data.enabled,
          configuration,
          version: { increment: 1 },
          updatedById: actorId,
        },
        create: {
          code: "LEVERAGE_POLICY",
          name: "Leverage default policy",
          description: "Class and instrument defaults and maximum leverage ratios",
          severity: "WARNING",
          enabled: body.data.enabled,
          configuration,
          updatedById: actorId,
        },
      });

      await appendAuditEvent(tx, {
        actorId,
        action: "RISK_LEVERAGE_POLICY_UPDATED",
        domain: "CONFIGURATION",
        entityType: "RiskRule",
        entityId: "LEVERAGE_POLICY",
        metadata: {
          before: current
            ? {
                enabled: current.enabled,
                version: current.version,
                configuration: JSON.parse(JSON.stringify(current.configuration)) as Prisma.InputJsonValue,
              }
            : null,
          after: {
            enabled: saved.enabled,
            version: saved.version,
            configuration,
          },
          cancelledPendingRequestCount: cancelledPendingRequests,
        },
      });
      return { rule: saved, cancelledPendingRequests };
    }, { operation: "Direct leverage policy update" });

    return NextResponse.json({
      rule: {
        code: rule.rule.code,
        enabled: rule.rule.enabled,
        version: rule.rule.version,
        updatedAt: rule.rule.updatedAt.toISOString(),
      },
      cancelledPendingRequests: rule.cancelledPendingRequests,
    });
  } catch (error) {
    if (error instanceof AdminError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Direct leverage policy update failed:", error);
    return NextResponse.json({ error: "Unable to save the class leverage policy." }, { status: 500 });
  }
}
