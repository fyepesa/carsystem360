# Prueba de inyección SQL (control 3) · 2026-12-02T23:09:22Z · copia limpia local
## Catálogo normal (q=freno)
2 productos
## q=' OR '1'='1
0 productos 
## q=freno'; DROP TABLE "Product";--
0 productos 
## q=1 UNION SELECT password FROM "User"--
0 productos 
## Tabla Product después del intento
12
## Solicitud pública con SQL en el nombre y texto en la cantidad
{"error":"Seleccione el tipo de cliente."}
## Tabla Customer después
12
