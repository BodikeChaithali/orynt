import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import Logo from "./Logo";

export default function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="animate-pulse"><Logo size={40} /></div>
      </div>
    );
  }
  return user ? children : <Navigate to="/login" replace />;
}