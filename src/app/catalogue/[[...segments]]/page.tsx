import { PublicMarketplace } from "../../../components/catalogue/public-marketplace";
export const metadata = { title: "Wholesale catalogue | PT Market" };
export default async function Page({ params }: { params: Promise<{ segments?: string[] }> }) {
  const { segments = [] } = await params;
  return <PublicMarketplace section="catalogue" segments={segments} />;
}
