import deepseek from "./assets/providers/deepseek.svg";
import qianwen from "./assets/providers/qianwen.png";
import doubao from "./assets/providers/doubao.png";
import type { Provider } from "./types";

const logos: Record<Provider, string> = { deepseek, qianwen, doubao };
export function ProviderLogo({
  provider,
  size = 18,
}: {
  provider: Provider;
  size?: number;
}) {
  return (
    <img
      className={`provider-logo provider-logo-${provider}`}
      data-provider={provider}
      src={logos[provider]}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}
