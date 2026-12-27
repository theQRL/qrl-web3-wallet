import { Button } from "@/components/UI/Button";
import { Card, CardContent, CardFooter } from "@/components/UI/Card";
import { X } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

type ApprovalErrorFallbackProps = {
  origin: string;
  isRejecting: boolean;
  onReject: () => void;
};

/**
 * What an approval that cannot be drawn is replaced with: the origin that
 * asked and a way to reject, never a blank screen that holds the request
 * until it times out.
 */
export const ApprovalErrorFallback = ({
  origin,
  isRejecting,
  onReject,
}: ApprovalErrorFallbackProps) => {
  const { t } = useTranslation();
  return (
    <Card className="w-full" role="alert">
      <div className="p-6">
        <div className="mb-1 text-xs font-bold text-destructive">
          {t("dapp.error.title")}
        </div>
        <div>{t("dapp.error.description")}</div>
      </div>
      <CardContent>
        <div className="text-xs opacity-80">{t("dapp.origin.requestFrom")}</div>
        <div className="break-all font-bold">
          {origin || t("dapp.origin.unknown")}
        </div>
      </CardContent>
      <CardFooter>
        <Button
          className="w-full"
          variant="outline"
          type="button"
          disabled={isRejecting}
          aria-label={t("dapp.error.reject")}
          onClick={onReject}
        >
          <X className="mr-2 h-4 w-4" />
          {t("dapp.error.reject")}
        </Button>
      </CardFooter>
    </Card>
  );
};

type ApprovalErrorBoundaryProps = {
  fallback: ReactNode;
  children: ReactNode;
};

type ApprovalErrorBoundaryState = { hasError: boolean };

/**
 * Catches an error thrown while an approval screen renders. A request is
 * site-supplied data: one that a screen cannot draw must still leave the
 * user a way to see who sent it and to reject it. CIPH-QRLWEXT-15.
 */
class ApprovalErrorBoundary extends Component<
  ApprovalErrorBoundaryProps,
  ApprovalErrorBoundaryState
> {
  state: ApprovalErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ApprovalErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.warn(
      "QrlWeb3Wallet: the approval screen could not be displayed\n",
      error,
      info.componentStack,
    );
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

export default ApprovalErrorBoundary;
