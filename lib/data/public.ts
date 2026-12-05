import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/db/supabase-admin";
import type { Database } from "@/lib/db/database.types";
import {
  MAX_FEATURED_SERVICES,
  normalizeStoredFormSchema,
  PricingRuleDefinitionSchema,
  type FormFieldDefinition,
  type PricingRuleDefinition,
  type SectionDefinition,
} from "@/lib/domain/service-schema";

export interface PublicShopSettings {
  isOpen: boolean;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  closedNotice: string;
  updatedAt: string;
}

export interface PublicService {
  id: string;
  slug: string;
  name: string;
  description: string;
  isCollectibleOnline: boolean;
  isFeatured: boolean;
  basePricePaise: number;
  estimatedTurnaround: string;
  displayOrder: number;
  sections?: SectionDefinition[];
  formSchema: FormFieldDefinition[];
  pricingRules: PricingRuleDefinition[];
}

type ShopSettingsRow = Pick<
  Database["public"]["Tables"]["shop_settings"]["Row"],
  "is_open" | "phone" | "whatsapp" | "email" | "address" | "closed_notice" | "updated_at"
>;

type ServiceRow = Pick<
  Database["public"]["Tables"]["services"]["Row"],
  | "id"
  | "slug"
  | "name"
  | "description"
  | "is_collectible_online"
  | "is_featured"
  | "base_price_paise"
  | "estimated_turnaround"
  | "display_order"
  | "form_schema"
  | "pricing_rules"
>;

const PricingRulesArraySchema = z.array(PricingRuleDefinitionSchema);

function mapShopSettingsRow(row: ShopSettingsRow): PublicShopSettings {
  return {
    isOpen: row.is_open,
    phone: row.phone,
    whatsapp: row.whatsapp,
    email: row.email,
    address: row.address,
    closedNotice: row.closed_notice,
    updatedAt: row.updated_at,
  };
}

function mapServiceRow(row: ServiceRow): PublicService {
  const normalized = normalizeStoredFormSchema(row.form_schema ?? []);
  const pricingRules = PricingRulesArraySchema.parse(row.pricing_rules ?? []);

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    isCollectibleOnline: row.is_collectible_online,
    isFeatured: row.is_featured,
    basePricePaise: row.base_price_paise,
    estimatedTurnaround: row.estimated_turnaround,
    displayOrder: row.display_order,
    sections: normalized.sections,
    formSchema: normalized.fields,
    pricingRules,
  };
}

const SERVICE_SELECT_COLUMNS =
  "id, slug, name, description, is_collectible_online, is_featured, base_price_paise, estimated_turnaround, display_order, form_schema, pricing_rules";

/**
 * Fetches public shop status and contact information from `shop_settings` (`id = 1`).
 */
export async function getPublicShopSettings(): Promise<PublicShopSettings> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("shop_settings")
    .select("is_open, phone, whatsapp, email, address, closed_notice, updated_at")
    .eq("id", 1)
    .single();

  if (error || !data) {
    throw new Error(
      `Failed to load shop settings: ${error?.message ?? "row not found"}`
    );
  }

  return mapShopSettingsRow(data);
}

/**
 * Fetches all active services ordered by `display_order` ascending, then `name` ascending.
 */
export async function getActiveServices(): Promise<PublicService[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("services")
    .select(SERVICE_SELECT_COLUMNS)
    .eq("is_active", true)
    .order("display_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    throw new Error(`Failed to load active services: ${error.message}`);
  }

  return (data ?? []).map(mapServiceRow);
}

/**
 * Returns up to `MAX_FEATURED_SERVICES` (6) active services for the landing page:
 * pinned services first, topped up with remaining active services to reach 6.
 */
export function selectFeaturedServices(
  services: PublicService[]
): PublicService[] {
  const pinned = services.filter((service) => service.isFeatured);
  const unpinned = services.filter((service) => !service.isFeatured);
  return [...pinned, ...unpinned].slice(0, MAX_FEATURED_SERVICES);
}

/**
 * Fetches a single active service by its unique slug, or `null` if not found / inactive.
 */
export async function getActiveServiceBySlug(
  slug: string
): Promise<PublicService | null> {
  const normalizedSlug = slug.trim();
  if (!normalizedSlug) {
    return null;
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("services")
    .select(SERVICE_SELECT_COLUMNS)
    .eq("slug", normalizedSlug)
    .eq("is_active", true)
    .maybeSingle();

  if (error) {
    throw new Error(
      `Failed to load service "${normalizedSlug}": ${error.message}`
    );
  }

  return data ? mapServiceRow(data) : null;
}
