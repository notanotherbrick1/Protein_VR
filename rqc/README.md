# RQC em VR — animação WebXR da via de controle de qualidade associado ao ribossomo

Aplicativo web (three.js + WebXR) para o **Meta Quest 3**, em VR ou AR com passthrough, e também para o navegador do computador. Em 11 capítulos (~3 min), a animação mostra:

1. O ribossomo líder estola e o seguinte colide, formando um disomo (7QVP).
2. ZNF598 monoubiquitina eS10 e põe poli-Ub K63 em uS10 do ribossomo colidido.
3. O hRQT (ASCC3/ASCC2/TRIP4) é recrutado e engata a 40S do líder (7ZUW).
4. ASCC3 puxa o mRNA e o líder se dissocia em 40S + 60S–peptidil-tRNA.
5. NEMF se liga à 60S (3J92).
6. A Listerina é recrutada.
7. CAT tailing: a cauda de Ala empurra a cadeia e expõe uma Lys escondida no túnel.
8. A Listerina constrói poli-Ub K48 sobre a Lys exposta.
9. p97/VCP–NPL4 extrai a cadeia (6OA9) e ANKZF1 cliva o peptidil-tRNA.
10. O proteassomo 26S degrada a cadeia (6MSB).
11. A 60S é reciclada.

## Publicar no GitHub Pages

O WebXR só funciona em HTTPS. O GitHub Pages já serve com HTTPS.

1. Copie esta pasta inteira para o seu repositório, por exemplo em `Protein_VR/rqc/`.
2. Faça commit e push. A página fica em `https://notanotherbrick1.github.io/Protein_VR/rqc/`.
3. No Quest 3, abra essa URL no Meta Quest Browser e toque em **Entrar em VR** ou **Entrar em AR (passthrough)**.

Para testar no computador, rode `python3 -m http.server` dentro da pasta e abra `http://localhost:8000`. Abrir o `index.html` direto do disco não funciona, porque os módulos e o `fetch` precisam de um servidor.

## Controles no Quest 3

| Ação | Controle |
|---|---|
| Botões do painel | gatilho (ou pinça, com as mãos) |
| Próximo / anterior capítulo | A ou X / B ou Y |
| Avançar ou voltar no tempo | analógico ← → |
| Zoom | analógico ↑ ↓ |
| Mover ou girar o modelo | segurar com o grip |
| Escalar o modelo | dois grips, afastando ou aproximando as mãos |
| Reposicionar tudo à sua frente | botão **Recentrar** do painel |

## Editar o roteiro

Os textos, as durações, o enquadramento (`focus`, `yaw`, `zoom`) e os rótulos de cada capítulo ficam em `story.js`. Não é preciso mexer em `app.js` para mudar os textos.

## Estruturas e o que é esquemático

| Elemento | Fonte | Como entra na cena |
|---|---|---|
| Disomo humano colidido (mRNA XBP1u) | PDB 7QVP — Narita et al., Nat Commun 2022 | referencial de toda a cena |
| RQT (Slh1–Cue3–Rqt4) no ribossomo estolado | PDB 7ZUW — Best et al., Nat Commun 2023 (levedura) | sobreposto ao 18S do líder (RMSD 4,3 Å, 1368 P) |
| 60S–NEMF–Listerina–peptidil-tRNA | PDB 3J92 — Shao et al., Mol Cell 2015 (coelho) | sobreposto ao 28S do líder (RMSD 3,8 Å, 3584 P) |
| Cdc48–Npl4 com substrato | PDB 6OA9 — Twomey et al., Science 2019 (levedura) | posição esquemática; UFD1 não resolvida |
| Proteassomo 26S com substrato | PDB 6MSB — Dong et al., Nature 2019 (humano) | posição esquemática |
| Ubiquitina | PDB 1UBQ | cadeias com geometria ilustrativa |
| ZNF598 (res. 27–160) e ANKZF1 (res. 192–353) | AlphaFold DB AF-Q86UK7, AF-Q9H8Y5 (CC BY 4.0), só pLDDT > 70 | posição esquemática |
| tRNA no sítio A | aproximação: rotação do tRNA do sítio P | — |
| Túnel de saída | caminho de maior folga pela 60S de 7QVP, ancorado na cadeia nascente de 3J92 (desvio médio de 4,4 Å) | — |

As superfícies são gaussianas de baixa resolução, calculadas de todos os átomos pesados e simplificadas para cerca de 430 mil triângulos no total. A cinética e as trajetórias são ilustrativas.

## Regenerar os modelos

`tools/build_assets.py` não baixa nada sozinho. Ele lê os arquivos mmCIF de uma pasta `pdb/` e gera `assets/rqc_scene.glb` e `assets/rig.json`.

- Arquivos do PDB: 7QVP, 7ZUW, 3J92, 6OA9, 6MSB e 1UBQ, em `.cif.gz`.
- Arquivos do AlphaFold: `af/AF-Q86UK7.cif` e `af/AF-Q9H8Y5.cif`.
- Dependências: `pip install gemmi trimesh scikit-image fast-simplification scipy numpy`.

Para mudar o caminho da pasta, edite a variável `PDB` no topo do script.

three.js (MIT) está incluído em `vendor/`. A licença está em `vendor/THREE_LICENSE`.
