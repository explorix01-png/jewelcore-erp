import React from "react";
import { Link } from "react-router-dom";
import { KeyRound, ArrowLeft } from "lucide-react";
import AuthLayout from "@/components/AuthLayout";

// There is no email service: passwords are reset by a person with authority, never by a link.
export default function ForgotPassword() {
  return (
    <AuthLayout
      icon={KeyRound}
      title="Forgot your password?"
      subtitle="Your password is reset by your shop admin"
      footer={
        <Link to="/login" className="text-primary font-medium hover:underline">
          <ArrowLeft className="w-3 h-3 inline mr-1" />Back to log in
        </Link>
      }
    >
      <div className="space-y-3 text-sm text-foreground">
        <p><strong>Staff and cashiers:</strong> ask your shop owner or admin. They can set a new password for you in <em>Admin Control → Reset password</em>.</p>
        <p><strong>Shop owners:</strong> contact JewelX support to reset your password.</p>
        <p className="text-muted-foreground">After you log in, you can change your password any time in <em>Settings → Change password</em>.</p>
      </div>
    </AuthLayout>
  );
}
