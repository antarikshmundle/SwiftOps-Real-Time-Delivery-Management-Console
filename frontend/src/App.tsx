import { Spinner } from "./components/ui";
import { AuthProvider, useAuth } from "./context/AuthContext";
import AdminDashboard from "./pages/AdminDashboard";
import Login from "./pages/Login";
import RiderDashboard from "./pages/RiderDashboard";

function RoleRouter() {
  const { user, ready } = useAuth();
  if (!ready) {
    return (
      <div className="grid min-h-dvh place-items-center bg-slate-950">
        <Spinner label="Restoring session…" />
      </div>
    );
  }
  if (!user) return <Login />;
  return user.role === "admin" ? <AdminDashboard key={user.id} /> : <RiderDashboard key={user.id} />;
}

export default function App() {
  return (
    <AuthProvider>
      <RoleRouter />
    </AuthProvider>
  );
}
