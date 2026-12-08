import { Label } from "@/components/UI/Label";
import { MoveLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

type BackButtonProps = {
  navigationRoute?: string;
};

const BackButton = ({ navigationRoute }: BackButtonProps) => {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div
      data-testid="backButtonTestId"
      className="flex w-min cursor-pointer items-center gap-2 pb-4 transition-all hover:-ml-1 hover:text-secondary"
      onClick={() => {
        void (navigationRoute ? navigate(navigationRoute) : navigate(-1));
      }}
    >
      <MoveLeft />
      <Label className="cursor-pointer text-lg">{t('common.back')}</Label>
    </div>
  );
};

export default BackButton;
