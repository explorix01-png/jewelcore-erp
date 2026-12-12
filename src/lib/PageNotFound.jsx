import { Link, useLocation } from "react-router-dom";
import BrandMark from "@/components/BrandMark";

export default function PageNotFound() {
  const location = useLocation();
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6">
      <div className="max-w-md w-full text-center space-y-5">
        <div className="flex justify-center"><BrandMark size={48} id="nf" /></div>
        <div>
          <p className="text-6xl font-light text-muted-foreground/50">404</p>
          <h2 className="text-xl font-semibold mt-2">Page not found</h2>
          <p className="text-sm text-muted-foreground mt-2">
            There is no page at <span className="font-mono text-foreground">{location.pathname}</span>.
          </p>
        </div>
        <Link to="/" className="inline-flex items-center px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90">
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
