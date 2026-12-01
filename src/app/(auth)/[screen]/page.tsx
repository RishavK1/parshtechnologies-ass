import { notFound } from "next/navigation";
import { AuthScreen } from "../../../components/workspace/auth-screen";
import type { AuthMode } from "../../../components/workspace/auth-screen";
const screens = ["login", "signup", "verify-email", "forgot-password", "reset-password"];
export async function generateMetadata({ params }: { params: Promise<{ screen: string }> }) {
  const { screen } = await params;
  return { title: `${screen.replaceAll("-", " ")} | PT Market`, referrer: "no-referrer" };
}
export default async function Page({ params }: { params: Promise<{ screen: string }> }) {
  const { screen } = await params;
  if (!screens.includes(screen)) notFound();
  return <AuthScreen initialMode={screen as AuthMode} />;
}
