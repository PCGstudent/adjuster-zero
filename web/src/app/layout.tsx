import type { Metadata } from "next";
import "./globals.css";
import { LanguageProvider } from "@/i18n/provider";

export const metadata: Metadata = {
  title: "Adjuster Zero",
  description: "An autonomous claims department with a paper trail.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // <html lang> starts at "en" (the SSR language); the client provider updates it to
  // the stored preference after mount. The layout stays a server component — it just
  // renders the client LanguageProvider as a child.
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased">
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
