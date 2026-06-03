import { createFileRoute } from "@tanstack/react-router";
import { StickBridgeGame } from "@/components/StickBridgeGame";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Stick Bridge — Tap & Hold Skill Game" },
      {
        name: "description",
        content:
          "Hold to grow the bridge, release to drop it. Time it perfectly to cross every gap in this sunset-themed mobile skill game.",
      },
      { property: "og:title", content: "Stick Bridge — Tap & Hold Skill Game" },
      {
        property: "og:description",
        content:
          "Hold to grow the bridge, release to drop it. How far can you go?",
      },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <main className="fixed inset-0 h-[100dvh] w-screen overflow-hidden">
      <StickBridgeGame />
    </main>
  );
}
