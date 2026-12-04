// Logo 3G Trade (file in public/). `className` decide la dimensione nel punto d'uso.
export default function Logo({ className = "logo" }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/logo-3gtrade.svg" alt="3G Trade" width="650" height="159" className={className} />;
}
