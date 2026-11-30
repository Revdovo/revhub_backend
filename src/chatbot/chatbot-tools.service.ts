import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SupabaseService } from '../common/supabase/supabase.service';

export interface CatalogVehicle {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  base_price: number;
  specs: Record<string, unknown>;
  model_year?: number | null;
  highlight_reason?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export const CHATBOT_AVAILABLE_TOOLS: ToolDefinition[] = [
  {
    name: 'search_vehicles',
    description: 'Tìm kiếm danh sách xe máy theo ngân sách tối đa, phân khúc (SCOOTER, UNDERBONE, MANUAL, ELECTRIC, hoặc ALL), thương hiệu hoặc mục đích sử dụng.',
    parameters: {
      budgetMaxVnd: { type: 'number', description: 'Ngân sách tối đa tính bằng VND (ví dụ: 40000000 cho 40 triệu)' },
      category: { type: 'string', enum: ['SCOOTER', 'UNDERBONE', 'MANUAL', 'ELECTRIC', 'ALL'], description: 'Phân khúc xe muốn tìm. Dùng ALL nếu khách muốn xem các dòng xe khác không giới hạn phân khúc.' },
      brand: { type: 'string', description: 'Hãng xe (Honda, Yamaha, Dat Bike, VinFast, Selex, Suzuki...)' },
      purpose: { type: 'string', enum: ['COMMUTE', 'STUDENT', 'CARGO', 'TOURING'], description: 'Mục đích sử dụng chính' },
      maxSeatHeightMm: { type: 'number', description: 'Chiều cao yên tối đa (mm) phù hợp với người lái' },
      limit: { type: 'number', description: 'Số lượng xe tối đa cần lấy (mặc định 6)' },
    },
  },
  {
    name: 'get_vehicle_detail',
    description: 'Xem thông số kỹ thuật chi tiết, giá bán niêm yết và đặc điểm nổi bật của một mẫu xe cụ thể.',
    parameters: {
      query: { type: 'string', description: 'Tên xe hoặc slug xe (ví dụ: "Dat Bike ERA E1", "Honda Vision", "Yamaha Janus")' },
    },
  },
  {
    name: 'compare_vehicles',
    description: 'So sánh trực diện 2 đến 3 mẫu xe về mức giá, chiều cao yên, dung tích cốp, mức tiêu thụ nhiên liệu/quãng đường di chuyển.',
    parameters: {
      vehicleNames: { type: 'array', items: { type: 'string' }, description: 'Danh sách tên hoặc slug các xe cần so sánh' },
    },
  },
  {
    name: 'get_budget_range_overview',
    description: 'Xem tổng quan số lượng và phân bố các dòng xe có sẵn trong một tầm giá cụ thể.',
    parameters: {
      budgetMaxVnd: { type: 'number', description: 'Ngân sách tối đa tính bằng VND' },
    },
  },
  {
    name: 'request_human_handoff',
    description: 'Kích hoạt luồng chuyển giao cuộc trò chuyện sang chuyên viên tư vấn đại lý RevHub khi khách có nhu cầu vay trả góp, hợp đồng, đặt cọc giữ xe hoặc yêu cầu trực tiếp.',
    parameters: {
      reason: { type: 'string', description: 'Lý do cần chuyển tiếp sang chuyên viên tư vấn' },
    },
  },
];

@Injectable()
export class ChatbotToolsService {
  private readonly catalog: SupabaseClient;
  private cache?: { until: number; vehicles: CatalogVehicle[] };

  constructor(
    @Optional() private readonly db?: SupabaseService | ConfigService,
    @Optional() private readonly config?: ConfigService,
  ) {
    if (this.db && 'client' in this.db && (this.db as SupabaseService).client) {
      this.catalog = (this.db as SupabaseService).client;
    } else {
      const cfg = (this.config || this.db) as ConfigService | undefined;
      const url = cfg?.get<string>('SUPABASE_URL') || process.env.SUPABASE_URL || '';
      const key =
        cfg?.get<string>('SUPABASE_SERVICE_ROLE_KEY') ||
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        cfg?.get<string>('SUPABASE_ANON_KEY') ||
        process.env.SUPABASE_ANON_KEY ||
        '';
      this.catalog = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    }
  }

  async getAllActiveVehicles(): Promise<CatalogVehicle[]> {
    if (this.cache && this.cache.until > Date.now()) {
      return this.cache.vehicles;
    }
    const { data, error } = await this.catalog
      .from('product_models')
      .select('id,slug,name,name_en,brand,category,base_price,specs,model_year,highlight_reason')
      .eq('is_active', true)
      .is('deleted_at', null)
      .limit(1000);

    if (error || !data) return [];
    const vehicles = (data as any[]).filter(
      (row) =>
        typeof row.id === 'string' &&
        typeof row.name === 'string' &&
        row.base_price !== null &&
        row.base_price !== undefined,
    ) as CatalogVehicle[];

    this.cache = { until: Date.now() + 30_000, vehicles };
    return vehicles;
  }

  async executeTool(toolName: string, args: Record<string, any> = {}): Promise<{ toolName: string; result: any; summary: string }> {
    const all = await this.getAllActiveVehicles();

    switch (toolName) {
      case 'search_vehicles': {
        const budget = typeof args.budgetMaxVnd === 'number' && args.budgetMaxVnd > 0 ? args.budgetMaxVnd : undefined;
        const category = typeof args.category === 'string' && args.category.toUpperCase() !== 'ALL' ? args.category.toUpperCase() : undefined;
        const brand = typeof args.brand === 'string' && args.brand.trim() ? args.brand.trim().toUpperCase() : undefined;
        const maxSeat = typeof args.maxSeatHeightMm === 'number' ? args.maxSeatHeightMm : undefined;
        const limit = typeof args.limit === 'number' ? Math.min(args.limit, 10) : 6;

        const filtered = all.filter((v) => {
          if (budget !== undefined && Number(v.base_price) > budget) return false;
          if (category && v.category.toUpperCase() !== category) return false;
          if (brand && v.brand.toUpperCase() !== brand) return false;
          if (maxSeat !== undefined) {
            const seat = Number(v.specs?.seatHeightMm);
            if (Number.isFinite(seat) && seat > maxSeat) return false;
          }
          return true;
        });

        // Diversity across categories when category is ALL / not specified
        let selected: CatalogVehicle[] = [];
        if (!category && budget) {
          const byCategory: Record<string, CatalogVehicle[]> = {};
          for (const v of filtered) {
            const cat = v.category.toUpperCase();
            if (!byCategory[cat]) byCategory[cat] = [];
            byCategory[cat].push(v);
          }
          for (const cat of Object.keys(byCategory)) {
            // Sort each category by closest to budget first
            byCategory[cat].sort((a, b) => Number(b.base_price) - Number(a.base_price));
          }
          const cats = Object.keys(byCategory);
          let round = 0;
          while (selected.length < limit && round < 5) {
            let addedThisRound = false;
            for (const c of cats) {
              if (selected.length < limit && byCategory[c][round]) {
                selected.push(byCategory[c][round]);
                addedThisRound = true;
              }
            }
            if (!addedThisRound) break;
            round++;
          }
        }

        if (selected.length === 0) {
          if (budget) {
            selected = filtered.sort((a, b) => Number(b.base_price) - Number(a.base_price)).slice(0, limit);
          } else {
            selected = filtered.sort((a, b) => Number(a.base_price) - Number(b.base_price)).slice(0, limit);
          }
        }

        const items = selected.map((v) => ({
          id: v.id,
          name: v.name,
          slug: v.slug,
          brand: v.brand,
          category: v.category,
          price: Number(v.base_price),
          specs: v.specs || {},
          modelYear: Number(v.model_year) || undefined,
          weightKg: Number(v.specs?.wetWeightKg || v.specs?.curbWeightKg) || null,
          seatHeightMm: Number(v.specs?.seatHeightMm) || null,
          trunkVolumeL: Number(v.specs?.trunkVolumeL) || null,
          fuelConsumptionL100km: Number(v.specs?.fuelConsumptionL100km) || null,
          rangeKm: Number(v.specs?.rangeKm) || null,
          highlight: v.highlight_reason || '',
        }));

        const summary = `Tìm thấy ${items.length} mẫu xe${budget ? ` dưới ${Number(budget).toLocaleString('vi-VN')} đ` : ''}${category ? ` phân khúc ${category}` : ''}: ${items.map((i) => `${i.name} (${i.price.toLocaleString('vi-VN')} đ)`).join(', ')}`;

        return { toolName, result: items, summary };
      }

      case 'get_vehicle_detail': {
        const query = String(args.query || '').trim().toLowerCase();
        const found = all.find(
          (v) =>
            v.name.toLowerCase().includes(query) ||
            v.slug.toLowerCase().includes(query) ||
            v.id.toLowerCase() === query,
        );

        if (!found) {
          return { toolName, result: null, summary: `Không tìm thấy xe nào khớp với từ khóa "${query}".` };
        }

        const detail = {
          id: found.id,
          name: found.name,
          slug: found.slug,
          brand: found.brand,
          category: found.category,
          price: Number(found.base_price),
          specs: found.specs || {},
          highlight: found.highlight_reason || '',
        };

        return { toolName, result: detail, summary: `Chi tiết xe ${found.name}: Giá ${Number(found.base_price).toLocaleString('vi-VN')} đ, phân khúc ${found.category}.` };
      }

      case 'compare_vehicles': {
        const names = Array.isArray(args.vehicleNames) ? args.vehicleNames : [];
        const matches: any[] = [];

        for (const name of names) {
          const q = String(name).trim().toLowerCase();
          const match = all.find((v) => v.name.toLowerCase().includes(q) || v.slug.toLowerCase().includes(q));
          if (match && !matches.some((m) => m.id === match.id)) {
            matches.push({
              id: match.id,
              name: match.name,
              brand: match.brand,
              category: match.category,
              price: Number(match.base_price),
              seatHeightMm: Number(match.specs?.seatHeightMm) || null,
              trunkVolumeL: Number(match.specs?.trunkVolumeL) || null,
              fuelConsumptionL100km: Number(match.specs?.fuelConsumptionL100km) || null,
              rangeKm: Number(match.specs?.rangeKm) || null,
              weightKg: Number(match.specs?.wetWeightKg || match.specs?.curbWeightKg) || null,
            });
          }
        }

        return {
          toolName,
          result: matches,
          summary: `Đã đối chiếu ${matches.length} mẫu xe: ${matches.map((m) => m.name).join(' vs ')}.`,
        };
      }

      case 'get_budget_range_overview': {
        const budget = Number(args.budgetMaxVnd) || 40000000;
        const withinBudget = all.filter((v) => Number(v.base_price) <= budget);
        const categories: Record<string, number> = {};
        withinBudget.forEach((v) => {
          categories[v.category] = (categories[v.category] || 0) + 1;
        });

        const overview = {
          budgetMaxVnd: budget,
          totalAvailable: withinBudget.length,
          byCategory: categories,
          sampleVehicles: withinBudget.slice(0, 5).map((v) => ({ name: v.name, price: Number(v.base_price), category: v.category })),
        };

        return {
          toolName,
          result: overview,
          summary: `Có tổng cộng ${withinBudget.length} mẫu xe trong tầm giá dưới ${budget.toLocaleString('vi-VN')} đ, gồm ${Object.entries(categories).map(([cat, count]) => `${count} xe ${cat}`).join(', ')}.`,
        };
      }

      case 'request_human_handoff': {
        const reason = String(args.reason || 'Khách hàng cần chuyên viên hỗ trợ trực tiếp.');
        return {
          toolName,
          result: {
            required: true,
            reason,
            hotline: '1900 8888',
          },
          summary: `Yêu cầu kết nối chuyên viên: ${reason}`,
        };
      }

      default: {
        return {
          toolName: 'unknown',
          result: null,
          summary: `Tool "${toolName}" không tồn tại.`,
        };
      }
    }
  }
}
