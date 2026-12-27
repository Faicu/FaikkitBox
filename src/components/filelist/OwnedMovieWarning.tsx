// Avertisment la adăugarea manuală a unui film pe care îl ai deja.
export function OwnedMovieWarning({ owned, quality }: { owned: string[]; quality: string }) {
  if (owned.length === 0) return null;
  return (
    <div className="rounded-lg bg-amber-500/10 px-2 py-1.5 text-xs text-amber-300">
      {owned.includes(quality)
        ? `Ai deja filmul la ${quality}.`
        : `Ai deja filmul la ${owned.join(", ")}; se adaugă ca versiune nouă.`}
    </div>
  );
}
