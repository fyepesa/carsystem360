# Evidencias

Archivos generados por las pruebas (ya incluidos):

- `arranque-copia-limpia.txt`: `git clone` + `./iniciar.sh` sobre un PostgreSQL vacío.
- `control3-inyeccion-sql.md`: intentos de inyección SQL.
- `control7-respaldo-restauracion.txt`: respaldo, restauración y verificación de integridad.
- `limites-peticiones.txt`: bloqueo por intentos de inicio de sesión.

Capturas que debe tomar el equipo (PNG, nombre exacto):

| Archivo | Qué mostrar |
|---------|-------------|
| `control1-hash.png` | Supabase → Table Editor → `User`, columna `password` con hashes `$2a$10$…` |
| `control2-precio-403.png` | Asesor intentando cambiar un precio: mensaje de permiso denegado |
| `control4-gitleaks.png` | GitHub → Actions → «Revisión de secretos (gitleaks)» en verde |
| `control5-ia-expediente.png` | Bandeja del asesor con la urgencia y el borrador de una solicitud |
| `control6-auditoria.png` | Configuración y Auditoría filtrada por entidad |
| `control8-confirmacion.png` | Borrador de la IA antes de pulsar Enviar |
| `publicar-https.png` | Candado HTTPS en carsystem360.vercel.app |
| `publicar-rls.png` | Supabase con RLS activo en las tablas |
| `2fa-github.png`, `2fa-vercel.png`, `2fa-supabase.png` | Pantalla de seguridad de cada cuenta con la verificación en dos pasos activa |
| `presupuesto-ia.png` | Límite o alerta de gasto en la consola de la IA |

No incluya claves, tokens ni datos personales completos en las capturas.
