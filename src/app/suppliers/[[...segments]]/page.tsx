import { PublicMarketplace } from "../../../components/catalogue/public-marketplace";
export const metadata = { title: "Supplier directory | PT Market" };
export default async function Page({ params }: { params: Promise<{ segments?: string[] }> }) {
  const { segments = [] } = await params;
  return <PublicMarketplace section="suppliers" segments={segments} />;
}
