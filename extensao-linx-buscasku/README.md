# BuscaSKU — Sync Linx OMS (Extensão Chrome)

Extensão **somente leitura** que puxa automaticamente os pedidos em **Pendentes** e **Em Separação** do Linx OMS In Store (`instore.linxoms.com.br`) e envia para a lista em tempo real do **BuscaSKU** via Firebase.

## Como instalar no Chrome (3 passos)

1. Abra `chrome://extensions` no Chrome onde você usa o Linx.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione esta pasta (`extensao-linx-buscasku`).

## Como usar

- Fixe o ícone **BS** na barra do Chrome para ver a quantidade de SKUs ativos em tempo real.
- Basta manter a sessão logada no Linx OMS (funciona mesmo sem a aba do Linx estar em primeiro plano).
- Nenhum pedido é alterado no Linx (a extensão faz apenas requisições `GET`).
- Marcações de **Escolhido**, **Ruptura** e **Difícil** feitas pelos separadores no BuscaSKU são preservadas a cada atualização.
