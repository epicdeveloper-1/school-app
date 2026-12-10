import type { Metadata } from "next";
import { Fraunces, Outfit, Geist_Mono } from "next/font/google";
import { ProfileShell } from "@/components/profile-shell";
import { THEME_PREFERENCE_KEY } from "@/lib/theme-preference";
import "./globals.css";

const themeBootstrapScript = `
(function () {
  try {
    var key = ${JSON.stringify(THEME_PREFERENCE_KEY)};
    var raw = localStorage.getItem(key);
    if (raw === "dark") document.documentElement.classList.add("dark");
  } catch (_) {}
})();
`;

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  axes: ["SOFT", "WONK", "opsz"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Weekly Strategy | School week planner",
  description:
    "Plan your school week with one focus, daily priorities, and subject targets.",
  icons: {
    icon: [{ url: "/icon.png", type: "image/png" }],
    apple: [{ url: "/icon.png" }],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${fraunces.variable} ${outfit.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootstrapScript }} />
      </head>
      <body className="min-h-full flex flex-col font-sans">
        <ProfileShell>{children}</ProfileShell>
      </body>
    </html>
  );
}
