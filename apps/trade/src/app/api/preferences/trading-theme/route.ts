import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma, resolveUserId } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ThemeSchema = z.enum(["current", "modern", "old", "flat2027"]);
type TradingTheme = z.infer<typeof ThemeSchema>;

function settingsObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function storedTheme(value: unknown): TradingTheme | null {
  if (value === "current" || value === "modern" || value === "old" || value === "flat2027") return value;
  return null;
}

function themeFromSettings(settings: unknown): TradingTheme | null {
  const ui = settingsObject(settingsObject(settings).ui);
  const stored = storedTheme(ui.tradeTheme);
  if (stored === "old") return "current";
  if (stored === "flat2027") return "modern";
  return stored;
}

async function userId(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) return null;
  return resolveUserId(session.user.id);
}

export async function GET() {
  const id = await userId();
  if (!id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const profile = await prisma.userProfile.findUnique({
    where: { userId: id },
    select: { settings: true },
  });
  return NextResponse.json({ theme: themeFromSettings(profile?.settings) });
}

export async function POST(request: Request) {
  const id = await userId();
  if (!id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const parsed = ThemeSchema.safeParse(
    body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).theme
      : undefined,
  );
  if (!parsed.success) {
    return NextResponse.json({ error: "Theme must be classic or modern." }, { status: 400 });
  }

  const theme = parsed.data === "old"
    ? "current"
    : parsed.data === "flat2027"
      ? "modern"
      : parsed.data;
  await prisma.$transaction(async (tx) => {
    const profile = await tx.userProfile.findUnique({
      where: { userId: id },
      select: { settings: true },
    });
    const settings = settingsObject(profile?.settings);
    const ui = settingsObject(settings.ui);
    const nextSettings = {
      ...settings,
      ui: {
        ...ui,
        tradeTheme: theme,
      },
    };
    await tx.userProfile.upsert({
      where: { userId: id },
      create: { userId: id, settings: nextSettings },
      update: { settings: nextSettings },
    });
  });
  return NextResponse.json({ theme });
}
