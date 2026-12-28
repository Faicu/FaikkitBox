import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { HardDrive } from "lucide-react";
import { adminStatusQuery } from "../lib/queries";
import { adminLogout } from "../lib/auth/admin.functions";
import { DISK_BLOCK_MESSAGE } from "../lib/services/disk-health";

// Cu un disc defect, utilizatorii văd doar mesajul; adminul intră, cu un banner.
export function DiskGate({ children }: { children: ReactNode }) {
  const { data } = useQuery(adminStatusQuery);

  if (!data?.diskBlocked || !data.isAuthenticated) return <>{children}</>;

  if (data.isAdmin) {
    return (
      <>
        <div
          role="alert"
          className="border-b border-red-500/40 bg-red-500/15 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] text-center text-sm text-red-200"
        >
          Problemă de disc: {data.diskProblems?.join("; ")}. Utilizatorii sunt blocați, iar
          ștergerile sunt oprite.
        </div>
        {children}
      </>
    );
  }

  return (
    <div
      role="alert"
      className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center"
    >
      <HardDrive className="h-10 w-10 text-red-400" />
      <p className="max-w-sm text-base text-foreground">{DISK_BLOCK_MESSAGE}</p>
      <button
        onClick={() => {
          void adminLogout().then(() => window.location.assign("/login"));
        }}
        className="rounded-md border border-input px-4 py-2 text-sm text-muted-foreground hover:bg-accent"
      >
        Deconectare
      </button>
    </div>
  );
}
