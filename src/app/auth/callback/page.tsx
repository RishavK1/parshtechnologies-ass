import { AuthScreen } from "../../../components/workspace/auth-screen";
export const metadata = { title: "Confirm your account | PT Market", referrer: "no-referrer" };
export default function Page() { return <AuthScreen initialMode="callback" />; }
