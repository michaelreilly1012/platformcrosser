
import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "app.lovable.platformcrosser",
  appName: "Platform Crosser",
  webDir: "capacitor-web",
  server: {
    url: "https://platformcrosser.lovable.app",
    cleartext: false,
  },
  ios: {
    contentInset: "always",
  },
};

export default config;
