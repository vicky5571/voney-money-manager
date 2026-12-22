import { BottomNav } from "@/components/bottom-nav";
import { ThemeSyncBridge } from "@/components/theme-sync-bridge";
import { getAuthenticatedThemeBootstrap } from "@/lib/theme/server-theme";

export default async function MainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const bootstrap = await getAuthenticatedThemeBootstrap();

  return (
    <div className="flex flex-col min-h-dvh mx-auto w-full max-w-[430px] bg-background pt-[env(safe-area-inset-top,0px)]">
      {bootstrap && (
        <ThemeSyncBridge
          userId={bootstrap.userId}
          remoteTheme={bootstrap.remoteTheme}
        />
      )}

      {/* Main content area — scrollable, with bottom padding for nav */}
      <main className="flex-1 overflow-y-auto pb-24">
        {children}
      </main>

      {/* Fixed bottom navigation */}
      <BottomNav />
    </div>
  );
}
