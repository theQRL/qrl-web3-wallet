import { Card } from "@/components/UI/Card";
import DAppRequestFeature from "./DAppRequestFeature/DAppRequestFeature";

/**
 * The details of a connect, sign or send request. Who is asking is shown by
 * `DAppRequestOrigin`, above every approval screen.
 */
const DAppRequestWebsite = () => {
  return (
    <Card className="flex flex-col gap-4 p-4">
      <DAppRequestFeature />
    </Card>
  );
};

export default DAppRequestWebsite;
