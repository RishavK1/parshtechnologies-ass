import type { Metadata } from "next";
import localFont from "next/font/local";
import { ConfirmationProvider } from "../components/workspace/confirmation";
import { SessionProfileProvider } from "../components/home/live";
import "./globals.css";
import "./workspace.css";
import "./marketplace.css";

const inter = localFont({
  src: "../../assets/fonts/InterVariable.woff2",
  display: "swap",
  weight: "100 900",
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "PT Market | A better way to buy for business",
  description: "Explore wholesale supplies, compare quantity pricing and discover suppliers across six business categories. PT Market brings business buying together.",
  applicationName: "PT Market",
  icons: { icon: "/icon.svg" },
  openGraph: {
    title: "PT Market | A better way to buy for business",
    description: "The right products. Clearer pricing. A better way to source.",
    type: "website",
    locale: "en_IN",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={inter.variable}><body><SessionProfileProvider><ConfirmationProvider>{children}</ConfirmationProvider></SessionProfileProvider></body></html>;
}
