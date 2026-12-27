export function SignOutButton({ label = "Sign out" }: { label?: string }) {
  return (
    <form action="/auth/signout" method="post">
      <button type="submit" style={{ minHeight: 46, padding: "0 16px", borderRadius: 14, border: "2px solid var(--ink)", background: "#fff", color: "var(--ink)", fontWeight: 700 }}>
        {label}
      </button>
    </form>
  );
}
