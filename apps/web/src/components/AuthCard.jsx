import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import GraphBackground from "./GraphBackground";
import Logo from "./Logo";

/** Shared centered card used by the forgot, reset and confirm pages. */
export default function AuthCard({ children }) {
  return (
    <div className="relative grid min-h-screen place-items-center px-4">
      <GraphBackground className="z-0" />
      <motion.div
        initial={{ opacity: 0, y: 30, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 200, damping: 24 }}
        className="glass relative z-10 w-full max-w-md rounded-3xl p-8 shadow-2xl shadow-pulse/10"
      >
        <Link to="/" className="mb-6 block"><Logo /></Link>
        {children}
      </motion.div>
    </div>
  );
}