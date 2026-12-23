import { Announce } from "@/components/site/Announcer";

/** A neighborhood's page while the database rests, under the title it will have. */
export function AreaResting({ title }: { title: string }) {
  const text = "The site's data is resting. Try again in a moment.";
  return (
    <div className="space-y-4 pt-4 sm:pt-8">
      <h1 className="text-3xl leading-tight sm:text-4xl">{title}</h1>
      <p className="border-l-2 border-accent py-1 pl-4">{text}</p>
      <Announce text={text} />
    </div>
  );
}
