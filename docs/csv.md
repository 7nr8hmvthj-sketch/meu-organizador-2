# Importação e exportação de CSV

Na agenda, abra **CSV**. A importação mostra a prévia antes da confirmação e ignora eventos existentes ou repetidos no arquivo, comparando data, hora inicial e tipo (sem distinção de acentos, caixa ou espaços extras). Linhas inválidas não são importadas.

São aceitos CSV UTF-8 com `;` ou `,`, datas `DD/MM/AAAA`, `DD/MM/AA` ou `AAAA-MM-DD` e horários `HH:mm`. Também são aceitos arquivos do Plantãozinho com `start_date`, `end_date`, `title` e `notes`; datas ISO com `T` preservam a data e o horário escritos no arquivo.

A exportação permite todos os eventos ou um intervalo inclusivo e usa UTF-8 com BOM e `;`. As colunas, nesta ordem, são:

`Data;Tipo;Horario Inicio;Horario Fim;Descricao;Local;Status`

O status é `Ativo`, `Repassado` ou `Cancelado`. O local deve corresponder exatamente, ignorando caixa e acentos, a um local de trabalho cadastrado; nomes ausentes ou ambíguos tornam a linha inválida. Apenas administradores podem importar estados repassado ou cancelado, conforme as permissões existentes. O gerenciador não está disponível para treinadores, cuja visão da agenda é restrita.

O CSV não é um backup integral: campos como valor, cor, justificativa de repasse e classificação explícita de plantão não são exportados. Na importação, a classificação de plantão é inferida pelo tipo ou local.
