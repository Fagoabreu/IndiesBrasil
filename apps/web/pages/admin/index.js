import { Link } from "@primer/react";

export default function AdminPage() {
  return (
    <section>
      <ul>
        <li>
          <Link href="/admin/reports">Denúncias</Link>
        </li>
        <li>
          <Link href="/admin/moderation">Moderação</Link>
        </li>
        <li>
          <Link href="/admin/contact-types">Contact Types</Link>
        </li>
        <li>
          <Link href="/admin/tools">Tools</Link>
        </li>
        <li>
          <Link href="/admin/asset-categories">Categorias de Assets</Link>
        </li>
        <li>
          <Link href="/admin/services">Serviços</Link>
        </li>
        <li>
          <Link href="/admin/verificacoes">Verificações</Link>
        </li>
        <li>
          <Link href="/admin/users">Excluir conta</Link>
        </li>
      </ul>
    </section>
  );
}
