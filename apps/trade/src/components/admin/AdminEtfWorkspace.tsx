"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BriefcaseBusiness, CalendarDays, Check, CircleDollarSign, FileText, Hash, Pencil, Percent, Plus, RefreshCw, Search, Tag, UsersRound, UserRound, X } from "lucide-react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { SimpleDialog } from "@/components/ui/Dialog";
import { IdentityTile } from "@/components/ui/Initial";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/label";
import { RecordList, RecordStatusChip, type RecordDetailMeta } from "@/components/ui/RecordList";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "@/components/ui/StatCard";
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from "@/components/ui/Tabs";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/Textarea";
import { SectionHeader } from "./SectionHeader";
import { AdminEtfHoldingsWorkspace } from "./AdminEtfHoldingsWorkspace";

interface EtfProduct {
  id: string;
  code: string;
  name: string;
  description: string | null;
  available: boolean;
  minInvestmentUsd: string;
  maxInvestmentUsd: string;
  capacityUsd: string | null;
  startingPriceUsd: string;
  currentPriceUsd: string;
  dailyPriceGrowthPercent: string;
  nextPriceAt: string;
  lockPeriodDays: number;
  committedUsd: string;
  remainingCapacityUsd: string | null;
  openEnrollmentCount: number;
}

interface EtfProductsResponse {
  products: EtfProduct[];
}

interface ProductForm {
  code: string;
  name: string;
  description: string;
  available: boolean;
  minInvestmentUsd: string;
  maxInvestmentUsd: string;
  capacityUsd: string;
  startingPriceUsd: string;
  dailyPriceGrowthPercent: string;
  lockPeriodDays: string;
}

interface CustomerSearchHit {
  id: string;
  name: string | null;
  email: string | null;
  accountNo: string | null;
}

const EMPTY_FORM: ProductForm = {
  code: "",
  name: "",
  description: "",
  available: false,
  minInvestmentUsd: "",
  maxInvestmentUsd: "",
  capacityUsd: "",
  startingPriceUsd: "100",
  dailyPriceGrowthPercent: "",
  lockPeriodDays: "0",
};
const EMPTY_PRODUCTS: EtfProduct[] = [];
type ProductAvailabilityFilter = "ALL" | "AVAILABLE" | "UNAVAILABLE";

function productForm(product: EtfProduct): ProductForm {
  return {
    code: product.code,
    name: product.name,
    description: product.description ?? "",
    available: product.available,
    minInvestmentUsd: product.minInvestmentUsd,
    maxInvestmentUsd: product.maxInvestmentUsd,
    capacityUsd: product.capacityUsd ?? "",
    startingPriceUsd: product.startingPriceUsd,
    dailyPriceGrowthPercent: product.dailyPriceGrowthPercent,
    lockPeriodDays: String(product.lockPeriodDays),
  };
}

function productPayload(form: ProductForm) {
  return {
    ...form,
    description: form.description || null,
    capacityUsd: form.capacityUsd || null,
    lockPeriodDays: Number(form.lockPeriodDays),
  };
}

function productUpdatePayload(form: ProductForm) {
  return {
    name: form.name,
    description: form.description || null,
    available: form.available,
    minInvestmentUsd: form.minInvestmentUsd,
    maxInvestmentUsd: form.maxInvestmentUsd,
    capacityUsd: form.capacityUsd || null,
    dailyPriceGrowthPercent: form.dailyPriceGrowthPercent,
    lockPeriodDays: Number(form.lockPeriodDays),
  };
}

function formatUsd(value: string | null): string {
  if (value === null) return "Unlimited";
  const amount = Number(value);
  return Number.isFinite(amount)
    ? amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";
}

async function responseJson<T>(response: Response): Promise<T & { error?: string }> {
  const payload = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok) throw new Error(payload?.error ?? `Request failed with status ${response.status}.`);
  if (!payload) throw new Error("The server returned an empty response.");
  return payload;
}

function ProductFields({
  form,
  onChange,
  allowCode,
  idPrefix,
}: {
  form: ProductForm;
  onChange: (field: keyof ProductForm, value: string | boolean) => void;
  allowCode: boolean;
  idPrefix: string;
}) {
  const textField = (
    key: Exclude<keyof ProductForm, "available">,
    label: string,
    props: {
      type?: string;
      min?: string;
      max?: string;
      step?: string;
      required?: boolean;
      disabled?: boolean;
      placeholder?: string;
      startIcon?: ReactNode;
    } = {},
  ) => (
    <div key={key} className="flex flex-col gap-1.5">
      <Label htmlFor={`${idPrefix}-${String(key)}`}>{label}</Label>
      <Input
        id={`${idPrefix}-${String(key)}`}
        type={props.type ?? "text"}
        min={props.min}
        max={props.max}
        step={props.step}
        required={props.required}
        disabled={props.disabled}
        placeholder={props.placeholder}
        startIcon={props.startIcon}
        value={form[key]}
        onChange={(event) => onChange(key, event.target.value)}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3" aria-labelledby={`${idPrefix}-identity-heading`}>
        <div>
          <h3 id={`${idPrefix}-identity-heading`} className="text-sm font-semibold">Product details</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Set the name and customer-facing description.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {textField("code", "Product code", { required: true, disabled: !allowCode, placeholder: "e.g. BF-ETF-01", startIcon: <Hash size={13} strokeWidth={2} aria-hidden /> })}
          {textField("name", "Name", { required: true, placeholder: "e.g. Global Growth Fund", startIcon: <Tag size={13} strokeWidth={2} aria-hidden /> })}
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor={`${idPrefix}-description`}>Description <span className="font-normal text-muted-foreground">· optional</span></Label>
            <Textarea
              id={`${idPrefix}-description`}
              rows={3}
              maxLength={2000}
              value={form.description}
              onChange={(event) => onChange("description", event.target.value)}
              placeholder="Describe the investment strategy and key terms."
              startIcon={<FileText size={13} strokeWidth={2} aria-hidden />}
            />
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby={`${idPrefix}-terms-heading`}>
        <div>
          <h3 id={`${idPrefix}-terms-heading`} className="text-sm font-semibold">Pricing and investment terms</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">The configured growth is applied to the price once every 24 hours. Starting price is fixed after creation.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {textField("minInvestmentUsd", "Minimum investment (USD)", { type: "number", min: "0.00000001", step: "0.00000001", required: true, placeholder: "e.g. 100", startIcon: <CircleDollarSign size={13} strokeWidth={2} aria-hidden /> })}
          {textField("maxInvestmentUsd", "Maximum investment (USD)", { type: "number", min: "0.00000001", step: "0.00000001", required: true, placeholder: "e.g. 10000", startIcon: <CircleDollarSign size={13} strokeWidth={2} aria-hidden /> })}
          {textField("capacityUsd", "Capacity (USD)", { type: "number", min: "0.00000001", step: "0.00000001", placeholder: "Leave blank for unlimited", startIcon: <CircleDollarSign size={13} strokeWidth={2} aria-hidden /> })}
          {textField("startingPriceUsd", "Starting price per unit (USD)", { type: "number", min: "0.00000001", step: "0.00000001", required: true, disabled: !allowCode, placeholder: "e.g. 100", startIcon: <CircleDollarSign size={13} strokeWidth={2} aria-hidden /> })}
          {textField("dailyPriceGrowthPercent", "Daily price growth (%)", { type: "number", min: "0", max: "100", step: "0.0001", required: true, placeholder: "e.g. 0.25", startIcon: <Percent size={13} strokeWidth={2} aria-hidden /> })}
          {textField("lockPeriodDays", "Lock period (days)", { type: "number", min: "0", max: "3650", step: "1", required: true, placeholder: "e.g. 30", startIcon: <CalendarDays size={13} strokeWidth={2} aria-hidden /> })}
        </div>
      </section>

      <div className="flex items-center justify-between gap-4 rounded-lg bg-muted/50 px-3 py-3">
        <div className="min-w-0">
          <Label htmlFor={`${idPrefix}-available`} className="text-sm font-medium">Available for enrollment</Label>
          <p className="mt-0.5 text-xs text-muted-foreground">When enabled, traders can see and invest in this product.</p>
        </div>
        <Switch
          id={`${idPrefix}-available`}
          checked={form.available}
          onCheckedChange={(checked) => onChange("available", checked)}
          aria-label="Available for enrollment"
        />
      </div>
    </div>
  );
}

export function AdminEtfWorkspace() {
  const [data, setData] = useState<EtfProductsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [form, setForm] = useState<ProductForm>(EMPTY_FORM);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingForm, setEditingForm] = useState<ProductForm>(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [enrollingProduct, setEnrollingProduct] = useState<string | null>(null);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerResults, setCustomerResults] = useState<CustomerSearchHit[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerSearchHit | null>(null);
  const [customerSearchBusy, setCustomerSearchBusy] = useState(false);
  const [enrollmentAmount, setEnrollmentAmount] = useState("");
  const [availabilityFilter, setAvailabilityFilter] = useState<ProductAvailabilityFilter>("ALL");
  const [holdingsRefreshToken, setHoldingsRefreshToken] = useState(0);
  const pendingEnrollmentKeys = useRef(new Map<string, string>());

  const refresh = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const response = await fetch("/api/admin/etfs", { cache: "no-store" });
      setData(await responseJson<EtfProductsResponse>(response));
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load ETF products.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh(true);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (customerQuery.trim().length < 2 || selectedCustomer) {
      setCustomerResults([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      setCustomerSearchBusy(true);
      try {
        const response = await fetch(`/api/admin/users?q=${encodeURIComponent(customerQuery.trim())}&limit=8`, { cache: "no-store" });
        const result = await responseJson<{ users: CustomerSearchHit[] }>(response);
        if (active) setCustomerResults(result.users);
      } catch (cause) {
        if (active) setActionError(cause instanceof Error ? cause.message : "Unable to search customers.");
      } finally {
        if (active) setCustomerSearchBusy(false);
      }
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [customerQuery, selectedCustomer]);

  const updateForm = (field: keyof ProductForm, value: string | boolean) => {
    setForm((current) => ({ ...current, [field]: value }));
  };
  const updateEditingForm = (field: keyof ProductForm, value: string | boolean) => {
    setEditingForm((current) => ({ ...current, [field]: value }));
  };

  const createProduct = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setActionError(null);
    try {
      const response = await fetch("/api/admin/etfs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(productPayload(form)),
      });
      await responseJson<{ id: string }>(response);
      setForm(EMPTY_FORM);
      setCreateOpen(false);
      await refresh(true);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to create the ETF product.");
    } finally {
      setBusy(false);
    }
  };

  const saveProduct = async (productId: string) => {
    setBusy(true);
    setActionError(null);
    try {
      const payload = productUpdatePayload(editingForm);
      const response = await fetch(`/api/admin/etfs/${encodeURIComponent(productId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await responseJson<{ ok: boolean }>(response);
      setEditing(null);
      await refresh(true);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to update the ETF product.");
    } finally {
      setBusy(false);
    }
  };

  const enrollCustomer = async (productId: string) => {
    if (!selectedCustomer) return;
    const fingerprint = `${selectedCustomer.id}:${productId}:${enrollmentAmount.trim()}`;
    const pending = pendingEnrollmentKeys.current.get(productId);
    const idempotencyKey = pending?.startsWith(`${fingerprint}:`)
      ? pending.slice(fingerprint.length + 1)
      : crypto.randomUUID();
    pendingEnrollmentKeys.current.set(productId, `${fingerprint}:${idempotencyKey}`);
    setBusy(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/admin/etfs/${encodeURIComponent(productId)}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: selectedCustomer.id,
          principalUsd: enrollmentAmount.trim(),
          idempotencyKey,
        }),
      });
      await responseJson<{ enrollmentId: string }>(response);
      pendingEnrollmentKeys.current.delete(productId);
      setEnrollingProduct(null);
      setSelectedCustomer(null);
      setCustomerQuery("");
      setEnrollmentAmount("");
      setHoldingsRefreshToken((token) => token + 1);
      await refresh(true);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Unable to enroll this customer.");
    } finally {
      setBusy(false);
    }
  };

  const products = data?.products ?? EMPTY_PRODUCTS;
  const visibleProducts = products.filter((product) =>
    availabilityFilter === "ALL" ||
    (availabilityFilter === "AVAILABLE" ? product.available : !product.available),
  );
  const editingProduct = products.find((product) => product.id === editing) ?? null;
  const enrollmentProduct = products.find((product) => product.id === enrollingProduct) ?? null;
  const aggregate = useMemo(() => ({
    totalProducts: products.length,
    available: products.filter((product) => product.available).length,
    openEnrollments: products.reduce((sum, product) => sum + product.openEnrollmentCount, 0),
    committedUsd: products.reduce((sum, product) => sum + Number(product.committedUsd), 0),
  }), [products]);

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader
        eyebrow="Finance"
        icon={<BriefcaseBusiness size={18} strokeWidth={2} aria-hidden />}
        title="Managed ETFs"
        description="Configure ETF unit prices and daily growth, manage capacity, and enroll customers."
        action={
          <>
            <Button type="button" variant="outline" size="sm" loading={refreshing} onClick={() => void refresh(true)}>
              <RefreshCw data-icon="inline-start" />Refresh
            </Button>
            <Button type="button" size="sm" onClick={() => { setForm(EMPTY_FORM); setActionError(null); setCreateOpen(true); }}>
              <Plus data-icon="inline-start" />Create ETF
            </Button>
          </>
        }
      />

      {error && <Alert tone="err">{error} <button type="button" className="ml-2 underline" onClick={() => void refresh()}>Retry</button></Alert>}
      {actionError && !createOpen && !editingProduct && !enrollmentProduct && <Alert tone="err">{actionError}</Alert>}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 sm:gap-3">
        <StatCard
          label="Products"
          value={loading && !data ? "—" : aggregate.totalProducts.toLocaleString("en-US")}
          hint={`${aggregate.available} available for enrollment`}
          icon={<BriefcaseBusiness size={15} aria-hidden />}
        />
        <StatCard
          label="Open enrollments"
          value={loading && !data ? "—" : aggregate.openEnrollments.toLocaleString("en-US")}
          hint="Across all managed products"
          icon={<UsersRound size={15} aria-hidden />}
        />
        <StatCard
          label="Principal committed"
          value={loading && !data ? "—" : formatUsd(aggregate.committedUsd.toFixed(2))}
          hint="Current open investments"
          icon={<CircleDollarSign size={15} aria-hidden />}
        />
      </div>

      <TabsRoot defaultValue="products" className="w-full">
      <TabsList aria-label="ETF administration views">
        <TabsTrigger value="products">Products</TabsTrigger>
        <TabsTrigger value="holdings">User holdings</TabsTrigger>
      </TabsList>
      <TabsContent value="products" className="flex flex-col gap-4">
      <RecordList<EtfProduct>
        storageKey="blckforest:admin:list:etfs"
        ariaLabel="ETF product"
        title="ETF products"
        count={`${visibleProducts.length} of ${products.length}`}
        description="Select a product to review its terms, capacity, and enrollment actions."
        rows={visibleProducts}
        rowKey={(product) => product.id}
        search={{
          placeholder: "Search name, code, or description",
          text: (product) => `${product.name} ${product.code} ${product.description ?? ""}`,
        }}
        filters={
          <Select value={availabilityFilter} onValueChange={(value) => {
            if (value === "ALL" || value === "AVAILABLE" || value === "UNAVAILABLE") {
              setAvailabilityFilter(value);
            }
          }}>
            <SelectTrigger size="sm" className="w-full md:w-36" aria-label="Filter ETF products by availability">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All products</SelectItem>
                <SelectItem value="AVAILABLE">Available</SelectItem>
                <SelectItem value="UNAVAILABLE">Unavailable</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        leading={(product) => ({
          icon: <BriefcaseBusiness size={16} aria-hidden />,
          tone: product.available ? "brand" : "muted",
          title: product.name,
          secondary: <span className="font-mono">{product.code}</span>,
        })}
        columns={[
          {
            key: "currentPriceUsd",
            label: "Current price",
            sortable: true,
            align: "right",
            render: (product) => <span className="font-semibold tabular-nums">{formatUsd(product.currentPriceUsd)}</span>,
          },
          {
            key: "dailyPriceGrowthPercent",
            label: "Daily growth",
            sortable: true,
            align: "right",
            render: (product) => <span className="font-semibold tabular-nums text-up">{product.dailyPriceGrowthPercent}%</span>,
          },
          {
            key: "minInvestmentUsd",
            label: "Investment range",
            sortable: true,
            align: "right",
            render: (product) => <span className="tabular-nums">{formatUsd(product.minInvestmentUsd)} – {formatUsd(product.maxInvestmentUsd)}</span>,
          },
          {
            key: "remainingCapacityUsd",
            label: "Capacity left",
            sortable: true,
            align: "right",
            render: (product) => <span className="tabular-nums">{formatUsd(product.remainingCapacityUsd)}</span>,
          },
          {
            key: "openEnrollmentCount",
            label: "Open enrollments",
            sortable: true,
            align: "right",
            render: (product) => <span className="tabular-nums">{product.openEnrollmentCount}</span>,
          },
          {
            key: "available",
            label: "Status",
            render: (product) => <RecordStatusChip tone={product.available ? "up" : "muted"}>{product.available ? "Available" : "Unavailable"}</RecordStatusChip>,
          },
        ]}
        sortValue={(product, key) => {
          switch (key) {
            case "currentPriceUsd": return Number(product.currentPriceUsd);
            case "dailyPriceGrowthPercent": return Number(product.dailyPriceGrowthPercent);
            case "minInvestmentUsd": return Number(product.minInvestmentUsd);
            case "remainingCapacityUsd": return product.remainingCapacityUsd === null ? Number.POSITIVE_INFINITY : Number(product.remainingCapacityUsd);
            case "openEnrollmentCount": return product.openEnrollmentCount;
            case "available": return product.available ? 1 : 0;
            default: return "";
          }
        }}
        initialSort={{ key: "dailyPriceGrowthPercent", direction: "desc" }}
        loading={loading && !data}
        detailTitle="ETF product details"
        renderDetailHero={(product) => (
          <div className="flex flex-col items-center gap-2 rounded-xl bg-muted/50 px-4 py-6 text-center">
            <IdentityTile size="lg" tone="brand"><BriefcaseBusiness size={20} aria-hidden /></IdentityTile>
            <div className="text-sm font-semibold">{product.name}</div>
            <div className="font-mono text-xs text-muted-foreground">{product.code}</div>
            <RecordStatusChip tone={product.available ? "up" : "muted"}>{product.available ? "Available" : "Unavailable"}</RecordStatusChip>
          </div>
        )}
        renderDetailMeta={(product): RecordDetailMeta[] => [
          { label: "Description", value: product.description || "No product description." },
          { label: "Starting price", value: formatUsd(product.startingPriceUsd) },
          { label: "Current price", value: formatUsd(product.currentPriceUsd) },
          { label: "Daily price growth", value: `${product.dailyPriceGrowthPercent}%` },
          { label: "Next price update", value: new Date(product.nextPriceAt).toLocaleString() },
          { label: "Investment range", value: `${formatUsd(product.minInvestmentUsd)} – ${formatUsd(product.maxInvestmentUsd)}` },
          { label: "Capacity remaining", value: formatUsd(product.remainingCapacityUsd) },
          ...(product.capacityUsd === null ? [] : [{ label: "Capacity committed", value: `${formatUsd(product.committedUsd)} of ${formatUsd(product.capacityUsd)}` }]),
          { label: "Lock period", value: `${product.lockPeriodDays} days` },
          { label: "Open enrollments", value: product.openEnrollmentCount.toLocaleString("en-US") },
        ]}
        renderDetailExtra={(product) => (
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => { setEditing(product.id); setEditingForm(productForm(product)); setActionError(null); }}
            >
              <Pencil data-icon="inline-start" />Edit product
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!product.available || (product.remainingCapacityUsd !== null && Number(product.remainingCapacityUsd) < Number(product.minInvestmentUsd))}
              onClick={() => {
                setEnrollingProduct(product.id);
                setSelectedCustomer(null);
                setCustomerQuery("");
                setCustomerResults([]);
                setEnrollmentAmount(product.minInvestmentUsd);
                setActionError(null);
              }}
            >
              <UserRound data-icon="inline-start" />Enroll customer
            </Button>
          </div>
        )}
        emptyTitle="No ETF products match this view"
        emptyHint="Create a product or adjust the availability filter."
        emptyIcon={<BriefcaseBusiness size={18} aria-hidden />}
      />
      </TabsContent>
      <TabsContent value="holdings" className="min-w-0">
        <AdminEtfHoldingsWorkspace refreshToken={holdingsRefreshToken} />
      </TabsContent>
      </TabsRoot>

      <SimpleDialog
        open={createOpen}
        onClose={() => { if (!busy) setCreateOpen(false); }}
        title="Create ETF product"
        description="Set the starting unit price, daily price growth, investment limits, and lock period."
        icon={<Plus size={15} aria-hidden />}
        className="max-w-3xl"
      >
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void createProduct(event)}>
          <div className="max-h-[calc(100dvh-12rem)] overflow-y-auto p-4 sm:p-5">
            <ProductFields form={form} onChange={updateForm} allowCode idPrefix="etf-create" />
            {actionError && <Alert tone="err" className="mt-4">{actionError}</Alert>}
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-border-soft bg-muted/20 px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" loading={busy}><Plus data-icon="inline-start" />Create ETF</Button>
          </div>
        </form>
      </SimpleDialog>

      <SimpleDialog
        open={editingProduct !== null}
        onClose={() => { if (!busy) setEditing(null); }}
        title={editingProduct ? `Edit ${editingProduct.name}` : "Edit ETF product"}
        description="Price growth changes affect future daily updates for all open holdings. Starting price cannot be changed."
        icon={<Pencil size={15} aria-hidden />}
        className="max-w-3xl"
      >
        {editingProduct && (
          <form className="flex min-h-0 flex-col" onSubmit={(event) => { event.preventDefault(); void saveProduct(editingProduct.id); }}>
            <div className="max-h-[calc(100dvh-12rem)] overflow-y-auto p-4 sm:p-5">
              <ProductFields form={editingForm} onChange={updateEditingForm} allowCode={false} idPrefix={`etf-edit-${editingProduct.id}`} />
              {actionError && <Alert tone="err" className="mt-4">{actionError}</Alert>}
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-border-soft bg-muted/20 px-4 py-3 sm:flex-row sm:justify-end sm:px-5">
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" size="sm" loading={busy}><Check data-icon="inline-start" />Save changes</Button>
            </div>
          </form>
        )}
      </SimpleDialog>

      <SimpleDialog
        open={enrollmentProduct !== null}
        onClose={() => { if (!busy) setEnrollingProduct(null); }}
        title={enrollmentProduct ? `Enroll in ${enrollmentProduct.name}` : "Enroll customer"}
        description="Select a customer and investment amount. Their available USD balance will be debited."
        icon={<UserRound size={15} aria-hidden />}
        className="max-w-xl"
      >
        {enrollmentProduct && (
          <div className="flex flex-col gap-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/50 p-3">
              <div>
                <p className="text-sm font-semibold">{enrollmentProduct.name}</p>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">{enrollmentProduct.code}</p>
              </div>
              <div className="text-right">
                <p className="text-sm font-semibold tabular-nums">{formatUsd(enrollmentProduct.currentPriceUsd)} / unit</p>
                <p className="text-xs text-up">{enrollmentProduct.dailyPriceGrowthPercent}% daily growth</p>
                <p className="text-xs text-muted-foreground">{enrollmentProduct.lockPeriodDays} day lock</p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`etf-customer-${enrollmentProduct.id}`}>Customer</Label>
                <div className="relative">
                  <Input
                    id={`etf-customer-${enrollmentProduct.id}`}
                    value={selectedCustomer ? (selectedCustomer.email ?? selectedCustomer.name ?? selectedCustomer.id) : customerQuery}
                    onChange={(event) => {
                      setSelectedCustomer(null);
                      setCustomerQuery(event.target.value);
                    }}
                    placeholder="Search name, email, account, or ID"
                    startIcon={<Search size={14} aria-hidden />}
                  />
                  {selectedCustomer && (
                    <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear selected customer" className="absolute right-1 top-1/2 -translate-y-1/2" onClick={() => { setSelectedCustomer(null); setCustomerQuery(""); }}>
                      <X aria-hidden />
                    </Button>
                  )}
                  {customerResults.length > 0 && !selectedCustomer && (
                    <ul className="absolute left-0 right-0 top-full z-10 mt-1 max-h-56 overflow-auto rounded-lg border bg-popover p-1 shadow-lg">
                      {customerResults.map((customer) => (
                        <li key={customer.id}>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => { setSelectedCustomer(customer); setCustomerResults([]); setCustomerQuery(customer.email ?? customer.name ?? customer.id); }}
                            className="h-auto w-full flex-col items-start rounded-md px-3 py-2 text-left text-sm whitespace-normal"
                          >
                            <span className="font-medium">{customer.name ?? customer.email ?? "Unnamed customer"}</span>
                            <span className="text-xs text-muted-foreground">{customer.email ?? "No email"} · #{customer.accountNo ?? "—"}</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {customerSearchBusy && <p className="text-xs text-muted-foreground">Searching customers…</p>}
                {!customerSearchBusy && customerQuery.trim().length >= 2 && customerResults.length === 0 && !selectedCustomer && (
                  <p className="text-xs text-muted-foreground">No matching customers.</p>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`etf-customer-amount-${enrollmentProduct.id}`}>Investment (USD)</Label>
                <Input
                  id={`etf-customer-amount-${enrollmentProduct.id}`}
                  type="number"
                  min={enrollmentProduct.minInvestmentUsd}
                  max={enrollmentProduct.maxInvestmentUsd}
                  step="0.00000001"
                  value={enrollmentAmount}
                  onChange={(event) => setEnrollmentAmount(event.target.value)}
                  placeholder="e.g. 100"
                  startIcon={<CircleDollarSign size={13} strokeWidth={2} aria-hidden />}
                />
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              Allowed range: {formatUsd(enrollmentProduct.minInvestmentUsd)} – {formatUsd(enrollmentProduct.maxInvestmentUsd)}
              {enrollmentProduct.remainingCapacityUsd !== null && ` · ${formatUsd(enrollmentProduct.remainingCapacityUsd)} capacity remaining`}
            </p>
            <p className="text-xs text-muted-foreground">
              The investment buys fractional ETF units at the current price. Price growth is unrealized until the holding is closed.
            </p>
            {selectedCustomer && (
              <Alert tone="info">
                Enrolling <strong>{selectedCustomer.name ?? selectedCustomer.email ?? "customer"}</strong> will debit their available USD balance.
              </Alert>
            )}
            {actionError && <Alert tone="err">{actionError}</Alert>}
            <div className="flex flex-col-reverse gap-2 border-t border-border-soft pt-3 sm:flex-row sm:justify-end">
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setEnrollingProduct(null)}>Cancel</Button>
              <Button type="button" size="sm" disabled={!selectedCustomer} loading={busy} onClick={() => void enrollCustomer(enrollmentProduct.id)}>
                <UserRound data-icon="inline-start" />Enroll customer
              </Button>
            </div>
          </div>
        )}
      </SimpleDialog>
    </div>
  );
}
