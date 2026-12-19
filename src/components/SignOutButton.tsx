export function SignOutButton({ label = "Sign out" }: { label?: string }) {
  return (
    <form action="/auth/signout" method="post">
      <button type="submit" style={{ minHeight: 44, padding: "0 16px", borderRadius: 12, border: "1px solid #262626", background: "#0d0d0d", color: "var(--text)", fontWeight: 600 }}>
        {label}
      </button>
    </form>
  );
}
