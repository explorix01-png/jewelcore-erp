import React from "react";
import { Link } from "react-router-dom";
import AuthLayout from "@/components/AuthLayout";

// There is no email service: passwords are reset by a person with authority, never by a link.
export default function ForgotPassword() {
  return (
    <AuthLayout
      title="Forgot your password?"
      subtitle="Your password is reset by your shop admin"
      footer={<>Remembered it?<Link to="/login">Back to sign in</Link></>}
    >
      <div className="auth-note">
        <p><strong>Staff and cashiers:</strong> ask your shop owner or admin. They set a new password for you in <em>Admin Control → Reset password</em>.</p>
        <p><strong>Shop owners:</strong> contact JewelX support to reset your password.</p>
        <p>After signing in you can change your password any time from the key icon next to Log out.</p>
      </div>
    </AuthLayout>
  );
}
