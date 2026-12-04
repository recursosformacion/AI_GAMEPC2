export function SearchHelp({
  title,
  noun,
}: {
  title: string;
  noun: "compositor" | "obra";
}) {
  const name = noun === "compositor" ? "nombre" : "título";
  return (
    <div className="max-w-3xl space-y-3 text-[0.95rem] leading-relaxed text-osap-ink/85">
      <h2 className="font-display text-xl font-semibold text-osap-ink">{title}</h2>
      <p>
        Escribe un {name} o un patrón. Sin comodines se busca la cadena en cualquier parte
        del {name}.
      </p>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>
          <code className="rounded bg-osap-bg px-1 font-semibold">*</code> representa
          cualquier secuencia de texto, incluida una secuencia vacía:
          <span className="mt-1 block text-sm">
            <code>Bach*</code> empieza por Bach · <code>*Bach</code> termina en Bach ·{" "}
            <code>*Bach*</code> contiene Bach.
          </span>
        </li>
        <li>
          <code className="rounded bg-osap-bg px-1 font-semibold">?</code> representa
          exactamente un carácter:
          <span className="mt-1 block text-sm">
            <code>J?hn</code> encuentra John, Jahn, Jehn…
          </span>
        </li>
      </ul>
      <p className="text-sm">
        Los caracteres <code>%</code> y <code>_</code> se buscan literalmente; los únicos
        comodines son <code>*</code> y <code>?</code>.
      </p>
      <p>
        Puedes buscar solo con los filtros, sin escribir un {name}. El comodín{" "}
        <code>*</code> muestra todo lo que cumpla los filtros.
      </p>
      <p className="text-sm text-osap-ink/75">
        Los filtros de época, género e instrumento se aplican sobre la misma obra. La base
        de datos todavía tiene obras sin clasificar, así que pueden faltar resultados.
      </p>
    </div>
  );
}
