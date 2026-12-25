import { version } from "../../../package.json";
import { HOLIDAY_LINES } from "./holidaySources";
import { LEGAL_TEXT, LEGAL_URLS } from "./legal";
import { OutLink } from "./OutLink";
import { T } from "../../text";

export function AboutText() {
  return (
    <>
      <img className="about-mark" src="/logo-mark.svg" alt="" width={48} height={48} />
      <p>{T.shell.app(version)}</p>
      <OutLink url={LEGAL_URLS.privacy} text={LEGAL_TEXT.privacy} />
      {Object.values(HOLIDAY_LINES).map((line) => (
        <p key={line} className="dimp">
          {line}
        </p>
      ))}
    </>
  );
}
