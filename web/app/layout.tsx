import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Temperature Monitor",
  description: "Temperature and humidity readings from the Photon DHT11 sensor",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
