export type CategoryKey = "packaging" | "apparel" | "electronics" | "food" | "industrial" | "office";
export type Product = {
  id: string;
  name: string;
  category: CategoryKey;
  supplier: "Parsh Industrial Supply" | "Atlas Wholesale Co.";
  unit: "piece" | "kg";
  basePrice: number;
  description: string;
};

// Public demonstration catalogue, sampled from the existing hosted catalogue.
// This is a homepage preview, not a stock promise or an accepted quotation.
export const categories: { key: CategoryKey; name: string; short: string; description: string }[] = [
  { key: "packaging", name: "Packaging", short: "Packaging", description: "Made to pack, protect and deliver." },
  { key: "apparel", name: "Apparel & Uniforms", short: "Apparel", description: "Workwear that works as hard as you." },
  { key: "electronics", name: "Electronic Components", short: "Electronics", description: "The small parts behind the big picture." },
  { key: "food", name: "Food Ingredients", short: "Food ingredients", description: "Everyday staples, at business scale." },
  { key: "industrial", name: "Industrial Supplies", short: "Industrial", description: "Keep your next project moving." },
  { key: "office", name: "Office & Hospitality", short: "Office & hospitality", description: "Thoughtful essentials for busy spaces." },
];

export const products: Product[] = [
  { id: "3742a4fa-e322-4cb0-817f-87891e102e0c", name: "Corrugated Shipping Boxes", category: "packaging", supplier: "Parsh Industrial Supply", unit: "piece", basePrice: 18, description: "Corrugated boxes for everyday packing and dispatch. Available in small and large configurations." },
  { id: "0c4ea7a4-f6b3-4c0c-9007-0e642dc1f4b0", name: "Cotton Workwear Uniforms", category: "apparel", supplier: "Parsh Industrial Supply", unit: "piece", basePrice: 420, description: "Cotton workwear for your team. Choose a size and a navy or white finish." },
  { id: "69f18e71-f02c-4cfe-9f54-7acee7ba69de", name: "Industrial Terminal Blocks", category: "electronics", supplier: "Parsh Industrial Supply", unit: "piece", basePrice: 24, description: "Terminal blocks for electrical assembly. Available in standard and industrial grades." },
  { id: "333680ff-8050-498c-814d-62163c064e70", name: "Bulk Long-Grain Rice", category: "food", supplier: "Parsh Industrial Supply", unit: "kg", basePrice: 65, description: "Long-grain rice for commercial kitchens and food businesses. Food and organic grade options." },
  { id: "373cc882-cf6b-40e5-a187-0e56777f8367", name: "Hex Head Fasteners", category: "industrial", supplier: "Parsh Industrial Supply", unit: "piece", basePrice: 6, description: "Hex head fasteners for workshop and assembly needs. Steel and aluminium material options." },
  { id: "9b975075-2a15-444b-bf90-2e923db17376", name: "Desktop Document Trays", category: "office", supplier: "Parsh Industrial Supply", unit: "piece", basePrice: 110, description: "Document trays for organised workspaces. Choose a size and a black or white finish." },
  { id: "6ed2e075-e7f7-4d3c-8e49-c0d9c54a0bfb", name: "Kraft Retail Carry Bags", category: "packaging", supplier: "Atlas Wholesale Co.", unit: "piece", basePrice: 8, description: "Carry bags for retail and takeaway. Choose a size and a material for your needs." },
  { id: "9ee0cba8-287c-492c-b605-9c77dc160f0f", name: "Hospitality Staff Shirts", category: "apparel", supplier: "Atlas Wholesale Co.", unit: "piece", basePrice: 360, description: "Staff shirts for front-of-house teams. Available in navy and white, in small and large sizes." },
  { id: "db1651b9-161b-4f29-9378-c0b83baa0ac2", name: "PCB Connector Housings", category: "electronics", supplier: "Atlas Wholesale Co.", unit: "piece", basePrice: 12, description: "Connector housings for electronics assembly. Standard and industrial grade options." },
  { id: "8c71fb0f-c780-4152-afd5-9e7a71ae4ac2", name: "Wholegrain Wheat Flour", category: "food", supplier: "Atlas Wholesale Co.", unit: "kg", basePrice: 42, description: "Wholegrain flour for food preparation at scale. Food and organic grade options." },
  { id: "6dfc1632-87ed-4936-904a-82609a1fafc4", name: "Workshop Mounting Brackets", category: "industrial", supplier: "Atlas Wholesale Co.", unit: "piece", basePrice: 85, description: "Mounting brackets for workshop projects. Choose steel or aluminium, in two sizes." },
  { id: "a5586828-e682-48ee-b608-44c17d7003db", name: "Restaurant Menu Holders", category: "office", supplier: "Atlas Wholesale Co.", unit: "piece", basePrice: 95, description: "Menu holders for hospitality spaces. Black or white finishes, in small and large sizes." },
];

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });
export function money(value: number) { return inr.format(value); }
export function previewPrice(base: number, quantity: number) {
  return Math.round(base * (quantity >= 1000 ? 85 : quantity >= 500 ? 92 : 100)) / 100;
}
