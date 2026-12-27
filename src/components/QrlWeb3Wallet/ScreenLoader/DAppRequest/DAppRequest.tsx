import { DAPP_REQUEST_PORT_NAME } from "@/scripts/constants/streamConstants";
import { useStore } from "@/stores/store";
import { getRequestOrigin } from "@/utilities/originUtil";
import { Loader } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import browser from "webextension-polyfill";
import CircuitBackground from "../Shared/CircuitBackground/CircuitBackground";
import ApprovalErrorBoundary, {
  ApprovalErrorFallback,
} from "./ApprovalErrorBoundary/ApprovalErrorBoundary";
import DAppRequestOrigin from "./DAppRequestOrigin/DAppRequestOrigin";
import DAppRequestContentSelection from "./DAppRequestContentSelection/DAppRequestContentSelection";
import PhishingWarning from "./PhishingWarning/PhishingWarning";

const DAppRequest = observer(() => {
  const { qrlStore, dAppRequestStore, settingsStore } = useStore();
  const { qrlConnection } = qrlStore;
  const { isLoading } = qrlConnection;
  const { dAppRequestData, approvalProcessingStatus, onPermission } =
    dAppRequestStore;
  const { hasCompleted, isProcessing } = approvalProcessingStatus;
  const { phishingDetectionEnabled } = settingsStore;

  const [acknowledgedRequestId, setAcknowledgedRequestId] = useState<string>();

  const phishingResult = dAppRequestData?.phishingResult;
  const isDomainPhishing =
    phishingDetectionEnabled && (phishingResult?.isDomainPhishing ?? false);
  const requestId = dAppRequestData?.requestId;
  const showPhishingWarning =
    isDomainPhishing && (!requestId || acknowledgedRequestId !== requestId);
  const phishingDetectorUnavailable =
    phishingDetectionEnabled &&
    phishingResult !== undefined &&
    phishingResult.detectorStatus !== undefined &&
    phishingResult.detectorStatus !== "ready";

  useEffect(() => {
    if (hasCompleted) {
      window.close();
    }
  }, [hasCompleted]);

  // Hold a port open while the dApp request is on screen, one port per
  // request, and tell the middleware which request this screen shows. The
  // middleware stops its response timer once the port is bound, and listens
  // for the port's disconnect to resolve as user-rejected when the popup is
  // closed without an explicit Approve/Reject click.
  useEffect(() => {
    if (!requestId) return;
    let port: browser.Runtime.Port | undefined;
    try {
      port = browser.runtime.connect({ name: DAPP_REQUEST_PORT_NAME });
      port.postMessage({ requestId });
    } catch {
      // SW not reachable; the middleware's safety timeout will resolve.
    }
    return () => {
      try {
        port?.disconnect();
      } catch {
        // already disconnected
      }
    };
  }, [requestId]);

  if (isLoading) {
    return (
      <div className="flex justify-center pt-48">
        <Loader className="animate-spin" size={86} />
      </div>
    );
  }

  const rawSenderUrl: unknown = dAppRequestData?.requestData?.senderData?.url;
  const senderUrl = typeof rawSenderUrl === "string" ? rawSenderUrl : "";
  let domain = "";
  try {
    domain = new URL(senderUrl).hostname;
  } catch {
    // invalid URL
  }

  return (
    <>
      <CircuitBackground />
      <div className="relative z-10 flex flex-col items-center space-y-4 p-4">
        {phishingDetectorUnavailable && (
          <div className="w-full max-w-md rounded-md border border-yellow-500 bg-yellow-50 p-2 text-xs text-yellow-900 dark:bg-yellow-900/30 dark:text-yellow-200">
            {phishingResult?.detectorStatus === "stale-fallback" ? (
              <><strong>Phishing list is out of date.</strong> The wallet checked
                this dApp against an older list. Verify the origin before approving.</>
            ) : (
              <><strong>Phishing protection unavailable.</strong> The wallet
                could not load its phishing blocklist. Verify the origin before approving.</>
            )}
          </div>
        )}
        <ApprovalErrorBoundary
          key={requestId}
          fallback={
            <ApprovalErrorFallback
              origin={getRequestOrigin(senderUrl)}
              isRejecting={isProcessing}
              onReject={() => {
                void onPermission(false);
              }}
            />
          }
        >
          <DAppRequestOrigin />
          <DAppRequestContentSelection key={requestId} />
        </ApprovalErrorBoundary>
      </div>
      <PhishingWarning
        isOpen={showPhishingWarning}
        domain={domain}
        matchedDomain={phishingResult?.matchedDomain}
        onReject={() => onPermission(false)}
        onProceedAnyway={() => setAcknowledgedRequestId(requestId)}
      />
    </>
  );
});

export default DAppRequest;
